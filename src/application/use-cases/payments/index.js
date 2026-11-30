import { Payment } from "../../../domain/entities/index.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import { todayLocal } from "../../../shared/dates.js";
import { buildBillableDays, allocatePayments } from "../../../domain/services/DebtAllocation.js";
import { makeRateResolver } from "../../../domain/services/RateSchedule.js";

const validOid = (id) => typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);
const safeNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const cop = (n) =>
  new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(Number(n) || 0);

export class AddPaymentUseCase {
  constructor({ paymentRepository, carRepository, settingsRepository, fcmNotifier, deviceTokenRepository, savingsRepository, offDayRepository }) {
    this.payments = paymentRepository;
    this.cars = carRepository;
    // Opcionales: si están presentes, se envía un push informativo al registrar
    // el pago (respeta el interruptor global y la categoría "Pagos").
    this.settings = settingsRepository;
    this.fcm = fcmNotifier;
    this.devices = deviceTokenRepository;
    // Ledger del ahorro: cuando el pago incluye el ahorro diario, se separa aquí.
    this.savings = savingsRepository;
    // Días no trabajados: se usan para saber si el día indicado ya está pagado.
    this.offDays = offDayRepository;
  }
  async execute({ carId, date, amount, note, savings }) {
    if (!validOid(carId)) throw new ValidationError("Identificador de carro inválido");
    const car = await this.cars.findById(carId);
    if (!car) throw new NotFoundError("El carro indicado no existe");

    // Reparto del monto SIN efectos secundarios: el ahorro diario (si aplica) se
    // separa antes de validar, porque solo la parte de tarifa cubre el día.
    const rawAmount = Math.round(safeNum(amount));
    const savingsDaily = Math.round(safeNum(car.savingsDaily));
    const wantsSavings = savings === true && !!car.savingsEnabled && savingsDaily > 0 && rawAmount > savingsDaily;
    const tariffAmount = wantsSavings ? rawAmount - savingsDaily : rawAmount;

    // Validaciones del día: no se paga un día no trabajado ni más de lo que se debe.
    await this.assertDayPayable(car, date, tariffAmount);

    // El ahorro va al ledger aparte; el resto cubre la tarifa del día.
    if (wantsSavings && this.savings) {
      try {
        await this.savings.create({
          carId, date, type: "aporte", amount: savingsDaily,
          note: `Ahorro del pago del ${date}`,
        });
      } catch (err) {
        console.warn("[ahorro] no se pudo registrar:", err && err.message ? err.message : String(err));
      }
    }

    const payment = new Payment({ carId, date, amount: tariffAmount, note });
    const created = await this.payments.create(payment);
    // El push es informativo y best-effort: nunca debe romper el registro del pago.
    await this.notifyPayment(car, created);
    return created;
  }

  /**
   * Valida el pago sobre un día usando el mismo modelo de reparto del detalle de
   * deuda (pago al día más cercano a su fecha):
   *   - Un día marcado como NO trabajado no admite pagos: hay que desmarcarlo primero.
   *   - Un día ya cubierto por completo no admite otro pago (evita duplicados).
   *   - El monto no puede superar lo que todavía se debe ese día.
   * Los días fuera de rango (posteriores a hoy o previos al inicio) no se validan.
   */
  async assertDayPayable(car, date, amount) {
    if (!this.offDays || !date) return;
    try {
      const [allPayments, allOffDays] = await Promise.all([
        this.payments.findAll(),
        this.offDays.findAll(),
      ]);
      const carOffDays = allOffDays.filter((o) => String(o.carId) === String(car.id));
      const offDates = new Set(carOffDays.map((o) => o.date));

      // Un día marcado como no trabajado no admite pagos.
      if (offDates.has(date)) {
        throw new ValidationError(
          "Ese día está marcado como no trabajado. Desmárcalo primero para poder registrar un pago."
        );
      }

      const carPayments = allPayments
        .filter((p) => String(p.carId) === String(car.id))
        .map((p) => ({ date: p.date, amount: safeNum(p.amount), createdAt: p.createdAt }))
        .sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0));
      const rateAt = makeRateResolver(car);
      const billableDates = buildBillableDays(car.startDate, todayLocal(), offDates);
      const row = allocatePayments(billableDates, rateAt, carPayments).find((r) => r.date === date);
      if (!row) return; // fuera de rango: no se valida

      if (row.paid) throw new ValidationError("Ese día ya está pagado por completo");

      const pay = Math.round(safeNum(amount));
      if (pay > 0 && pay > row.remaining + 0.001) {
        throw new ValidationError(
          `El monto supera lo que se debe ese día (${cop(row.remaining)} pendientes).`
        );
      }
    } catch (err) {
      // Los errores de validación se propagan; los fallos de infraestructura no
      // deben impedir registrar el pago.
      if (err instanceof ValidationError) throw err;
      console.warn("[pagos] no se pudo validar el día:", err && err.message ? err.message : String(err));
    }
  }

  async notifyPayment(car, payment) {
    try {
      if (!this.fcm || !this.fcm.enabled || !this.devices || !this.settings) return;
      const s = await this.settings.get();
      if (!s || s.pushEnabled === false || s.pushPayments === false) return;
      const devices = await this.devices.findAll();
      if (!devices.length) return;
      const label = car.alias || car.name || "";
      const title = "💰 Pago registrado";
      const body = `${car.plate}${label ? ` · ${label}` : ""} — ${cop(payment.amount)}`;
      const data = { type: "payment", carId: String(car.id || "") };
      for (const d of devices) {
        const r = await this.fcm.send(d.token, { title, body, data, platform: d.platform });
        if (r && r.code === "messaging/registration-token-not-registered") {
          await this.devices.removeByToken(d.token);
        }
      }
    } catch (err) {
      console.warn("[push] pago no notificado:", err && err.message ? err.message : String(err));
    }
  }
}

export class DeletePaymentUseCase {
  constructor({ paymentRepository }) {
    this.payments = paymentRepository;
  }
  async execute({ id }) {
    if (!validOid(id)) throw new ValidationError("Identificador inválido");
    await this.payments.delete(id);
    return { ok: true };
  }
}
