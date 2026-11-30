import { describe, it, expect, vi } from "vitest";
import {
  normalizeRateSchedule, rateOnDate, makeRateResolver, upsertRateEntry, removeRateEntry, setRateFrom,
} from "../src/domain/services/RateSchedule.js";
import { allocatePayments, buildBillableDays } from "../src/domain/services/DebtAllocation.js";
import { computeMetrics } from "../src/domain/services/MetricsService.js";
import { Car } from "../src/domain/entities/Car.js";
import { Handover } from "../src/domain/entities/Handover.js";
import { GetCarDebtDetailUseCase } from "../src/application/use-cases/cars/GetCarDebtDetailUseCase.js";
import { SetCarRateUseCase, DeleteCarRateUseCase } from "../src/application/use-cases/cars/index.js";
import { RegisterHandoverUseCase } from "../src/application/use-cases/handovers/index.js";

const OID = "000000000000000000000000";

describe("💵 RateSchedule — historial de tarifas por fecha", () => {
  it("normaliza: descarta inválidas, ordena, redondea y quita duplicados (gana la última)", () => {
    const s = normalizeRateSchedule([
      { desde: "2024-11-20", valor: "70000" },
      { desde: "2024-09-01", valor: 80000.4 },
      { desde: "malo", valor: 1 },
      { desde: "2024-11-20", valor: 71000 },
      { desde: "2024-10-01", valor: -5 },
    ]);
    expect(s).toEqual([
      { desde: "2024-09-01", valor: 80000 },
      { desde: "2024-11-20", valor: 71000 },
    ]);
  });

  it("sin historial → [] (se usa la tarifa única)", () => {
    expect(normalizeRateSchedule(undefined)).toEqual([]);
    expect(normalizeRateSchedule([])).toEqual([]);
  });

  it("rateOnDate usa la entrada vigente (la más reciente con desde ≤ fecha)", () => {
    const s = [
      { desde: "2024-09-01", valor: 80000 },
      { desde: "2024-11-20", valor: 70000 },
    ];
    expect(rateOnDate("2024-09-01", s, 0)).toBe(80000);
    expect(rateOnDate("2024-11-19", s, 0)).toBe(80000);
    expect(rateOnDate("2024-11-20", s, 0)).toBe(70000);
    expect(rateOnDate("2024-12-31", s, 0)).toBe(70000);
  });

  it("rateOnDate cae al fallback para fechas anteriores a la primera entrada", () => {
    const s = [{ desde: "2024-11-20", valor: 70000 }];
    expect(rateOnDate("2024-11-19", s, 80000)).toBe(80000);
  });

  it("makeRateResolver: sin historial devuelve la tarifa única, con historial respeta la fecha", () => {
    const flat = makeRateResolver({ rate: 50000, startDate: "2024-01-01" });
    expect(flat("2024-06-01")).toBe(50000);

    const car = { rate: 70000, startDate: "2024-09-01", tarifas: [{ desde: "2024-11-20", valor: 70000 }] };
    const r = makeRateResolver(car);
    expect(r("2024-09-15")).toBe(70000); // fallback = rate actual
    expect(r("2024-11-25")).toBe(70000);
  });

  it("upsertRateEntry agrega o reemplaza por fecha; removeRateEntry elimina", () => {
    let s = upsertRateEntry([], { desde: "2024-09-01", valor: 80000 });
    s = upsertRateEntry(s, { desde: "2024-11-20", valor: 70000 });
    s = upsertRateEntry(s, { desde: "2024-09-01", valor: 85000 });
    expect(s).toEqual([
      { desde: "2024-09-01", valor: 85000 },
      { desde: "2024-11-20", valor: 70000 },
    ]);
    expect(removeRateEntry(s, "2024-09-01")).toEqual([{ desde: "2024-11-20", valor: 70000 }]);
  });

  it("setRateFrom conserva la tarifa anterior desde el inicio cuando no hay historial", () => {
    const s = setRateFrom([], { desde: "2024-11-20", valor: 70000, prevValue: 80000, startDate: "2024-09-01" });
    expect(s).toEqual([
      { desde: "2024-09-01", valor: 80000 },
      { desde: "2024-11-20", valor: 70000 },
    ]);
  });

  it("setRateFrom no siembra tarifa previa si el cambio arranca en el inicio del carro", () => {
    const s = setRateFrom([], { desde: "2024-09-01", valor: 80000, prevValue: 0, startDate: "2024-09-01" });
    expect(s).toEqual([{ desde: "2024-09-01", valor: 80000 }]);
  });
});

describe("🧮 allocatePayments acepta un resolver (fecha) => tarifa", () => {
  it("cada día se cobra con su tarifa vigente", () => {
    const dates = buildBillableDays("2024-09-01", "2024-09-04");
    const rateAt = (d) => (d < "2024-09-03" ? 80000 : 70000);
    const rows = allocatePayments(dates, rateAt, []);
    expect(rows.map((r) => r.amount)).toEqual([80000, 80000, 70000, 70000]);
    expect(rows[2].remaining).toBe(70000);
  });

  it("un pago cubre un día según SU tarifa vigente", () => {
    const dates = buildBillableDays("2024-09-01", "2024-09-03");
    const rateAt = (d) => (d < "2024-09-03" ? 80000 : 70000);
    const rows = allocatePayments(dates, rateAt, [{ date: "2024-09-03", amount: 70000 }]);
    expect(rows[2].paid).toBe(true); // 70000 cubre el día de 70000
    expect(rows[0].paid).toBe(false);
  });
});

describe("📊 MetricsService — esperado suma la tarifa vigente de cada día", () => {
  it("la tarifa cambia a mitad de camino y el esperado refleja cada tramo", () => {
    const car = {
      id: "A", plate: "AAA", name: "", rate: 70000, startDate: "2024-09-01", active: true,
      tarifas: [
        { desde: "2024-09-01", valor: 80000 },
        { desde: "2024-11-20", valor: 70000 },
      ],
    };
    const m = computeMetrics({ cars: [car], payments: [], expenses: [], offDays: [], refinances: [], today: "2024-12-01" });
    const expected = 80 * 80000 + 12 * 70000; // 6.400.000 + 840.000
    expect(m.perCar.A.billableDays).toBe(92);
    expect(m.perCar.A.expected).toBe(expected);
    expect(m.totalExpected).toBe(expected);
  });

  it("carro sin historial: sigue cobrando la tarifa única", () => {
    const car = { id: "A", plate: "AAA", name: "", rate: 100, startDate: "2024-01-01", active: true };
    const m = computeMetrics({ cars: [car], payments: [], expenses: [], offDays: [], refinances: [], today: "2024-01-11" });
    expect(m.perCar.A.expected).toBe(11 * 100);
  });
});

describe("🚗 Car.normalizeTarifas", () => {
  it("ordena y descarta entradas inválidas; toJSON incluye tarifas", () => {
    const c = new Car({
      plate: "ABC123", rate: 70000,
      tarifas: [
        { desde: "2024-11-20", valor: 70000 },
        { desde: "2024-09-01", valor: 80000 },
        { desde: "x", valor: 1 },
      ],
    });
    expect(c.tarifas).toEqual([
      { desde: "2024-09-01", valor: 80000 },
      { desde: "2024-11-20", valor: 70000 },
    ]);
    expect(c.toJSON().tarifas).toHaveLength(2);
  });
});

describe("🧾 Detalle de deuda con cambio de tarifa (escenario real)", () => {
  it("80 días × 80.000 + 12 días × 70.000 = 7.240.000", async () => {
    const car = new Car({
      id: OID, plate: "ABC123", name: "Conductor", rate: 70000, startDate: "2024-09-01",
      tarifas: [
        { desde: "2024-09-01", valor: 80000 },
        { desde: "2024-11-20", valor: 70000 },
      ],
    });
    const uc = new GetCarDebtDetailUseCase({
      carRepository: { findById: async () => car },
      paymentRepository: { findAll: async () => [] },
      offDayRepository: { findAll: async () => [] },
    });

    const d = await uc.execute({ carId: OID, today: "2024-12-01" });
    expect(d.billableDays).toBe(92);
    expect(d.totalExpected).toBe(7240000);
    expect(d.totalDebt).toBe(7240000);
    expect(d.rate).toBe(70000);
    expect(d.tarifas).toHaveLength(2);

    const before = d.days.filter((x) => x.date <= "2024-11-19");
    const after = d.days.filter((x) => x.date >= "2024-11-20");
    expect(before).toHaveLength(80);
    expect(after).toHaveLength(12);
    expect(before.every((x) => x.amount === 80000)).toBe(true);
    expect(after.every((x) => x.amount === 70000)).toBe(true);
  });
});

describe("💵 Casos de uso de tarifas", () => {
  const makeCarRepo = (car) => {
    const repo = { car, update: vi.fn(async (c) => { repo.car = c; return c; }) };
    repo.findById = vi.fn(async () => repo.car);
    return repo;
  };

  it("SetCarRateUseCase siembra la tarifa previa y actualiza la vigente", async () => {
    const repo = makeCarRepo(new Car({ id: OID, plate: "ABC123", rate: 80000, startDate: "2024-09-01" }));
    const uc = new SetCarRateUseCase({ carRepository: repo });

    const car = await uc.execute({ id: OID, desde: "2024-11-20", valor: 70000 });

    expect(car.tarifas).toEqual([
      { desde: "2024-09-01", valor: 80000 },
      { desde: "2024-11-20", valor: 70000 },
    ]);
    expect(car.rate).toBe(70000);
    expect(repo.update).toHaveBeenCalledTimes(1);
  });

  it("SetCarRateUseCase valida fecha y tarifa", async () => {
    const uc = new SetCarRateUseCase({ carRepository: makeCarRepo(new Car({ id: OID, plate: "ABC123" })) });
    await expect(uc.execute({ id: OID, desde: "20-11-2024", valor: 70000 })).rejects.toThrow(/vigencia/);
    await expect(uc.execute({ id: OID, desde: "2024-11-20", valor: -1 })).rejects.toThrow(/Tarifa/);
  });

  it("DeleteCarRateUseCase elimina la entrada y resincroniza la vigente", async () => {
    const repo = makeCarRepo(new Car({
      id: OID, plate: "ABC123", rate: 70000, startDate: "2024-09-01",
      tarifas: [
        { desde: "2024-09-01", valor: 80000 },
        { desde: "2024-11-20", valor: 70000 },
      ],
    }));
    const uc = new DeleteCarRateUseCase({ carRepository: repo });

    const car = await uc.execute({ id: OID, desde: "2024-11-20" });
    expect(car.tarifas).toEqual([{ desde: "2024-09-01", valor: 80000 }]);
    expect(car.rate).toBe(80000);
  });

  it("DeleteCarRateUseCase falla si la fecha no existe en el historial", async () => {
    const uc = new DeleteCarRateUseCase({
      carRepository: makeCarRepo(new Car({ id: OID, plate: "ABC123", rate: 80000, startDate: "2024-09-01" })),
    });
    await expect(uc.execute({ id: OID, desde: "2024-11-20" })).rejects.toThrow(/No existe/);
  });
});

describe("🤝 Entrega con nueva tarifa registra la vigencia", () => {
  it("al entregar a otro conductor con otra tarifa, se conserva la anterior", async () => {
    const car = new Car({ id: OID, plate: "ABC123", rate: 80000, startDate: "2024-09-01" });
    const store = [new Handover({ id: "h1", carId: OID, driverName: "Ana", startDate: "2024-09-01" })];
    const repo = {
      findActiveByCar: vi.fn(async () => store.find((h) => !h.endDate) || null),
      create: vi.fn(async (h) => { h.id = "h2"; store.push(h); return h; }),
      update: vi.fn(async (h) => h),
    };
    const cars = { findById: vi.fn(async () => car), update: vi.fn(async (c) => c) };
    const uc = new RegisterHandoverUseCase({ handoverRepository: repo, carRepository: cars });

    const created = await uc.execute({ carId: OID, driverName: "Beto", date: "2024-11-20", rate: 70000 });

    expect(created.driverName).toBe("Beto");
    expect(car.tarifas).toEqual([
      { desde: "2024-09-01", valor: 80000 },
      { desde: "2024-11-20", valor: 70000 },
    ]);
    expect(car.rate).toBe(70000);
    expect(cars.update).toHaveBeenCalledTimes(1);
  });

  it("sin tarifa nueva no toca el historial", async () => {
    const car = new Car({ id: OID, plate: "ABC123", rate: 80000, startDate: "2024-09-01" });
    const repo = {
      findActiveByCar: vi.fn(async () => null),
      create: vi.fn(async (h) => { h.id = "h2"; return h; }),
      update: vi.fn(async (h) => h),
    };
    const cars = { findById: vi.fn(async () => car), update: vi.fn(async (c) => c) };
    const uc = new RegisterHandoverUseCase({ handoverRepository: repo, carRepository: cars });

    await uc.execute({ carId: OID, driverName: "Beto", date: "2024-11-20" });
    expect(car.tarifas).toEqual([]);
    expect(cars.update).not.toHaveBeenCalled();
  });
});
