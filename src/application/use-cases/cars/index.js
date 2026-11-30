import { Car } from "../../../domain/entities/Car.js";
import { setRateFrom, removeRateEntry } from "../../../domain/services/RateSchedule.js";
import { NotFoundError, ConflictError, ValidationError } from "../../../shared/errors.js";
import { GetCarDebtDetailUseCase } from "./GetCarDebtDetailUseCase.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validOid = (id) => typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);

export class ListCarsUseCase {
  constructor({ carRepository }) {
    this.cars = carRepository;
  }
  async execute({ includeInactive = false } = {}) {
    return this.cars.findAll({ includeInactive: !!includeInactive });
  }
}

export class AddCarUseCase {
  constructor({ carRepository }) {
    this.cars = carRepository;
  }
  async execute({ plate, name, alias, brand, type, rate, startDate, savingsEnabled, savingsDaily }) {
    const car = new Car({ plate, name, alias, brand, type, rate, startDate, active: true, savingsEnabled, savingsDaily }).validate();
    const existing = await this.cars.findByPlate(car.plate);
    if (existing) {
      if (!existing.active) {
        existing.active = true;
        existing.name = car.name || existing.name;
        existing.alias = car.alias || existing.alias;
        existing.brand = car.brand || existing.brand;
        existing.type = car.type || existing.type;
        existing.rate = car.rate;
        existing.startDate = car.startDate;
        existing.savingsEnabled = car.savingsEnabled;
        existing.savingsDaily = car.savingsDaily;
        existing.validate();
        return this.cars.update(existing);
      }
      throw new ConflictError(`Ya existe un carro activo con la placa ${car.plate}`);
    }
    return this.cars.create(car);
  }
}

export class UpdateCarUseCase {
  constructor({ carRepository }) {
    this.cars = carRepository;
  }
  async execute({ id, plate, name, alias, brand, type, rate, startDate, savingsEnabled, savingsDaily }) {
    if (!validOid(id)) throw new ValidationError("Identificador de carro inválido");
    const car = await this.cars.findById(id);
    if (!car) throw new NotFoundError("Carro no encontrado");

    if (plate !== undefined) {
      const newPlate = Car.normalizePlate(plate);
      if (newPlate !== car.plate) {
        const other = await this.cars.findByPlate(newPlate);
        if (other && String(other.id) !== String(car.id)) {
          throw new ConflictError(`Ya existe un carro con la placa ${newPlate}`);
        }
        car.plate = newPlate;
      }
    }
    if (name !== undefined) car.name = String(name || "").trim().slice(0, 100);
    if (alias !== undefined) car.alias = String(alias || "").trim().slice(0, 100);
    if (brand !== undefined) car.brand = String(brand || "").trim().slice(0, 100);
    if (type !== undefined) car.type = String(type || "").trim().slice(0, 100);
    if (rate !== undefined) {
      const r = Number(rate);
      if (isNaN(r)) throw new ValidationError("Tarifa inválida");
      car.rate = r;
    }
    if (startDate !== undefined) car.startDate = startDate || null;
    if (savingsEnabled !== undefined) car.savingsEnabled = !!savingsEnabled;
    if (savingsDaily !== undefined) {
      const s = Number(savingsDaily);
      if (isNaN(s)) throw new ValidationError("Ahorro diario inválido");
      car.savingsDaily = s;
    }
    car.validate();
    return this.cars.update(car);
  }
}

/**
 * Programa un cambio de tarifa a partir de una fecha. Conserva la tarifa previa
 * para los días ya transcurridos y sincroniza `car.rate` con la tarifa vigente.
 */
export class SetCarRateUseCase {
  constructor({ carRepository }) {
    this.cars = carRepository;
  }
  async execute({ id, desde, valor }) {
    if (!validOid(id)) throw new ValidationError("Identificador de carro inválido");
    if (!DATE_RE.test(desde || "")) throw new ValidationError("Fecha de vigencia inválida (YYYY-MM-DD)");
    const v = Number(valor);
    if (!Number.isFinite(v) || v < 0) throw new ValidationError("Tarifa inválida");
    if (v > 1e11) throw new ValidationError("Tarifa excesiva");

    const car = await this.cars.findById(id);
    if (!car) throw new NotFoundError("Carro no encontrado");

    const schedule = setRateFrom(car.tarifas, {
      desde, valor: v, prevValue: car.rate, startDate: car.startDate,
    });
    car.tarifas = Car.normalizeTarifas(schedule);
    car.rate = car.tarifas.length ? car.tarifas[car.tarifas.length - 1].valor : Math.round(v);
    return this.cars.update(car);
  }
}

/** Elimina una entrada del historial de tarifas y resincroniza la tarifa vigente. */
export class DeleteCarRateUseCase {
  constructor({ carRepository }) {
    this.cars = carRepository;
  }
  async execute({ id, desde }) {
    if (!validOid(id)) throw new ValidationError("Identificador de carro inválido");
    if (!DATE_RE.test(desde || "")) throw new ValidationError("Fecha de vigencia inválida (YYYY-MM-DD)");
    const car = await this.cars.findById(id);
    if (!car) throw new NotFoundError("Carro no encontrado");

    const schedule = removeRateEntry(car.tarifas, desde);
    if (schedule.length === (car.tarifas || []).length) {
      throw new NotFoundError("No existe una tarifa con esa fecha de vigencia");
    }
    car.tarifas = Car.normalizeTarifas(schedule);
    car.rate = car.tarifas.length ? car.tarifas[car.tarifas.length - 1].valor : car.rate;
    return this.cars.update(car);
  }
}

export class DeactivateCarUseCase {
  constructor({ carRepository }) {
    this.cars = carRepository;
  }
  async execute({ id }) {
    if (!validOid(id)) throw new ValidationError("Identificador de carro inválido");
    const car = await this.cars.findById(id);
    if (!car) throw new NotFoundError("Carro no encontrado");
    car.deactivate();
    await this.cars.update(car);
    return { ok: true, id: car.id, plate: car.plate };
  }
}

export class ReactivateCarUseCase {
  constructor({ carRepository }) {
    this.cars = carRepository;
  }
  async execute({ id }) {
    if (!validOid(id)) throw new ValidationError("Identificador de carro inválido");
    const car = await this.cars.findById(id);
    if (!car) throw new NotFoundError("Carro no encontrado");
    car.active = true;
    await this.cars.update(car);
    return { ok: true, id: car.id, plate: car.plate };
  }
}

export { GetCarDebtDetailUseCase };
