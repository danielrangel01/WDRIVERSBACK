import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import { todayLocal } from "../../../shared/dates.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validOid = (id) => typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);
const safeNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round = (v) => Math.round(safeNum(v));
const TYPES = new Set(["aporte", "retiro"]);

/** Saldo del ahorro de un carro = suma(aportes) − suma(retiros). */
export function savingsBalance(movements = []) {
  return round(
    movements.reduce((s, m) => s + (m.type === "retiro" ? -safeNum(m.amount) : safeNum(m.amount)), 0)
  );
}

/**
 * Ahorro por conductor (además de la tarifa diaria): cubre gastos ocasionales
 * como daños al vehículo. Se lleva como un ledger de movimientos
 * (aportes diarios y retiros) y se resume en un saldo acumulado.
 */
export class GetSavingsUseCase {
  constructor({ savingsRepository, carRepository }) {
    this.savings = savingsRepository;
    this.cars = carRepository;
  }
  async execute({ carId } = {}) {
    if (!validOid(carId)) throw new ValidationError("Identificador de carro inválido");
    const car = await this.cars.findById(carId);
    if (!car) throw new NotFoundError("El carro indicado no existe");

    const movements = await this.savings.findByCar(carId);
    const balance = savingsBalance(movements);
    const totals = movements.reduce(
      (acc, m) => {
        if (m.type === "retiro") acc.withdrawn += safeNum(m.amount);
        else acc.deposited += safeNum(m.amount);
        return acc;
      },
      { deposited: 0, withdrawn: 0 }
    );

    return {
      carId: car.id,
      plate: car.plate,
      savingsEnabled: !!car.savingsEnabled,
      savingsDaily: round(car.savingsDaily),
      balance,
      deposited: round(totals.deposited),
      withdrawn: round(totals.withdrawn),
      movements,
    };
  }
}

/** Registra un movimiento del ahorro (aporte diario o retiro). */
export class AddSavingsMovementUseCase {
  constructor({ savingsRepository, carRepository }) {
    this.savings = savingsRepository;
    this.cars = carRepository;
  }
  async execute({ carId, date, type = "aporte", amount, note } = {}) {
    if (!validOid(carId)) throw new ValidationError("Identificador de carro inválido");
    const car = await this.cars.findById(carId);
    if (!car) throw new NotFoundError("El carro indicado no existe");

    const t = DATE_RE.test(String(date || "")) ? date : todayLocal();
    const kind = TYPES.has(type) ? type : "aporte";
    const value = round(amount);
    if (value <= 0) throw new ValidationError("El monto del ahorro debe ser mayor a cero");

    if (kind === "retiro") {
      const current = savingsBalance(await this.savings.findByCar(carId));
      if (value > current) throw new ValidationError("El retiro supera el saldo del ahorro");
    }

    const movement = await this.savings.create({
      carId, date: t, type: kind, amount: value, note: String(note || "").slice(0, 200),
    });
    const balance = savingsBalance(await this.savings.findByCar(carId));
    return { movement, balance };
  }
}

export class DeleteSavingsMovementUseCase {
  constructor({ savingsRepository }) {
    this.savings = savingsRepository;
  }
  async execute({ id } = {}) {
    if (!validOid(id)) throw new ValidationError("Identificador inválido");
    await this.savings.delete(id);
    return { ok: true };
  }
}
