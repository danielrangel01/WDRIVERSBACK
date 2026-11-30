import { describe, it, expect, vi } from "vitest";
import { Car } from "../src/domain/entities/Car.js";
import { GetCarDebtDetailUseCase } from "../src/application/use-cases/cars/GetCarDebtDetailUseCase.js";

const OID = "000000000000000000000000";

function makeCar(overrides = {}) {
  return new Car({
    id: OID,
    plate: "ABC123",
    name: "Conductor 1",
    rate: 100000,
    startDate: "2024-01-01",
    active: true,
    ...overrides,
  });
}

describe("📊 GetCarDebtDetailUseCase — desglose día a día de la deuda", () => {
  it("carId inválido → ValidationError", async () => {
    const uc = new GetCarDebtDetailUseCase({
      carRepository: { findById: vi.fn() },
      paymentRepository: {},
      offDayRepository: {},
    });
    await expect(uc.execute({ carId: "malo" })).rejects.toThrow(/inválido/);
  });

  it("carro no existe → NotFoundError", async () => {
    const uc = new GetCarDebtDetailUseCase({
      carRepository: { findById: vi.fn(async () => null) },
      paymentRepository: {},
      offDayRepository: {},
    });
    await expect(uc.execute({ carId: OID })).rejects.toThrow(/no existe/);
  });

  it("calcula días cobrables: startDate hasta today, excluye offDays", async () => {
    // startDate 2024-01-01 → cobran desde 2024-01-01 hasta 2024-01-05 = 5 días
    const car = makeCar({ startDate: "2024-01-01" });
    const offDayRepo = {
      findAll: vi.fn(async () => [
        { id: "1", carId: OID, date: "2024-01-03", reason: "descanso", detail: "" },
      ]),
    };
    const paymentRepo = { findAll: vi.fn(async () => []) };
    const carRepo = { findById: vi.fn(async () => car) };
    const uc = new GetCarDebtDetailUseCase({
      carRepository: carRepo, paymentRepository: paymentRepo, offDayRepository: offDayRepo,
    });

    const d = await uc.execute({ carId: OID, today: "2024-01-05" });
    expect(d.billableDays).toBe(4); // 5 días - 1 offDay
    expect(d.days.map((x) => x.date)).toEqual(["2024-01-01", "2024-01-02", "2024-01-04", "2024-01-05"]);
    expect(d.totalExpected).toBe(4 * 100000);
    expect(d.totalDebt).toBe(4 * 100000);
    expect(d.unpaidDays).toBe(4);
  });

  it("asigna cada pago a su día cobrable (por fecha del pago)", async () => {
    const car = makeCar({ startDate: "2024-01-01", rate: 100000 });
    const offDayRepo = { findAll: vi.fn(async () => []) };
    // 2 pagos (01-02 y 01-03) → cada uno cubre su propio día
    const paymentRepo = {
      findAll: vi.fn(async () => [
        { id: "p1", carId: OID, date: "2024-01-02", amount: 100000, note: "", createdAt: 1 },
        { id: "p2", carId: OID, date: "2024-01-03", amount: 100000, note: "", createdAt: 2 },
      ]),
    };
    const carRepo = { findById: vi.fn(async () => car) };
    const uc = new GetCarDebtDetailUseCase({
      carRepository: carRepo, paymentRepository: paymentRepo, offDayRepository: offDayRepo,
    });

    const d = await uc.execute({ carId: OID, today: "2024-01-04" });
    expect(d.billableDays).toBe(4);
    expect(d.days[0].paid).toBe(false); // 01-01 sin pago
    expect(d.days[1].paid).toBe(true);  // 01-02
    expect(d.days[2].paid).toBe(true);  // 01-03
    expect(d.days[3].paid).toBe(false); // 01-04
    expect(d.paidDays).toBe(2);
    expect(d.unpaidDays).toBe(2);
    expect(d.totalPaid).toBe(200000);
    expect(d.totalDebt).toBe(200000);
  });

  it("pago parcial: un día queda con 'partial' si el abono no cubre la tarifa completa", async () => {
    const car = makeCar({ startDate: "2024-01-01", rate: 100000 });
    const offDayRepo = { findAll: vi.fn(async () => []) };
    const paymentRepo = {
      findAll: vi.fn(async () => [
        { id: "p1", carId: OID, date: "2024-01-02", amount: 75000, note: "", createdAt: 1 },
      ]),
    };
    const carRepo = { findById: vi.fn(async () => car) };
    const uc = new GetCarDebtDetailUseCase({
      carRepository: carRepo, paymentRepository: paymentRepo, offDayRepository: offDayRepo,
    });

    const d = await uc.execute({ carId: OID, today: "2024-01-02" });
    // el pago está fechado 01-02 → se aplica a ese día (no al 01-01)
    expect(d.days[1].paid).toBe(false);
    expect(d.days[1].partial).toBe(true);
    expect(d.days[1].paidAmount).toBe(75000);
    expect(d.days[1].remaining).toBe(25000);
  });

  it("un pago mayor a la tarifa diaria cubre varios días seguidos", async () => {
    const car = makeCar({ startDate: "2024-01-01", rate: 100000 });
    const offDayRepo = { findAll: vi.fn(async () => []) };
    // Un solo pago de 300000 debe cubrir 3 días completos
    const paymentRepo = {
      findAll: vi.fn(async () => [
        { id: "p1", carId: OID, date: "2024-01-02", amount: 300000, note: "", createdAt: 1 },
      ]),
    };
    const carRepo = { findById: vi.fn(async () => car) };
    const uc = new GetCarDebtDetailUseCase({
      carRepository: carRepo, paymentRepository: paymentRepo, offDayRepository: offDayRepo,
    });

    const d = await uc.execute({ carId: OID, today: "2024-01-04" });
    expect(d.billableDays).toBe(4);
    expect(d.days[0].paid).toBe(true);
    expect(d.days[1].paid).toBe(true);
    expect(d.days[2].paid).toBe(true);
    expect(d.days[3].paid).toBe(false);
    expect(d.paidDays).toBe(3);
    expect(d.unpaidDays).toBe(1);
    expect(d.totalDebt).toBe(100000);
  });

  it("incluye offDays y payments en la respuesta", async () => {
    const car = makeCar({ startDate: "2024-01-01" });
    const offDayRepo = {
      findAll: vi.fn(async () => [
        { id: "1", carId: OID, date: "2024-01-02", reason: "otro", detail: "Reparación" },
      ]),
    };
    const paymentRepo = {
      findAll: vi.fn(async () => [
        { id: "p1", carId: OID, date: "2024-01-03", amount: 100000, note: "abono", createdAt: 1 },
      ]),
    };
    const carRepo = { findById: vi.fn(async () => car) };
    const uc = new GetCarDebtDetailUseCase({
      carRepository: carRepo, paymentRepository: paymentRepo, offDayRepository: offDayRepo,
    });

    const d = await uc.execute({ carId: OID, today: "2024-01-03" });
    expect(d.offDays).toHaveLength(1);
    expect(d.offDays[0].reason).toBe("otro");
    expect(d.offDays[0].detail).toBe("Reparación");
    expect(d.payments).toHaveLength(1);
    expect(d.payments[0].amount).toBe(100000);
  });
});
