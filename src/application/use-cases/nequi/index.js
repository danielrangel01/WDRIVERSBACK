import { PendingPayment } from "../../../domain/entities/index.js";
import { formatCOP, payerLabel } from "../../../domain/services/AgentCommand.js";
import { NotFoundError, ValidationError, ConflictError } from "../../../shared/errors.js";

const validOid = (id) => typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NOTE = 500;

// dd/mm/aaaa a partir de "aaaa-mm-dd".
const dmy = (iso) => {
  const [y, m, d] = String(iso || "").split("-");
  return d ? `${d}/${m}/${y}` : String(iso || "");
};

// Fecha y hora del pago ("dd/mm/aaaa 6:56 p.m."), omitiendo la hora si no vino.
const when = (p) => `${dmy(p.detectedDate)}${p.detectedTime ? ` ${p.detectedTime}` : ""}`;

// Detecta pagos recibidos (Nequi) desde el buzón y los guarda como pendientes.
// Al detectar pagos NUEVOS notifica al admin por Telegram y por push (FCM):
// Telegram usa Ajustes.telegramChatId o el respaldo del entorno; el push va a
// todos los dispositivos registrados (respeta el interruptor global y "Pagos").
export class SyncNequiUseCase {
  constructor({ pendingPaymentRepository, mailReader, sendTelegram, getSettings, telegramChatId, fcmNotifier, deviceTokenRepository, log = console } = {}) {
    this.pending = pendingPaymentRepository;
    this.mail = mailReader;
    this.sendTelegram = sendTelegram;
    this.getSettings = getSettings;
    this.telegramChatId = telegramChatId || "";
    // Push FCM opcional: si no está disponible, solo se notifica por Telegram.
    this.fcm = fcmNotifier;
    this.devices = deviceTokenRepository;
    this.log = log;
  }

  async execute() {
    const res = await this.mail.fetchPaymentCandidates();
    if (!res || !res.configured) {
      return { ok: false, reason: "not_configured", scanned: 0, detected: 0, created: 0 };
    }

    const valid = [];
    for (const c of res.candidates) {
      try {
        valid.push(new PendingPayment({
          amount: c.amount,
          detectedDate: c.detectedDate,
          source: "nequi",
          from: c.from,
          payerName: c.payerName,
          subject: c.subject,
          snippet: c.snippet,
          messageId: c.messageId,
          status: "pending",
        }));
      } catch {
        // candidato inválido: se ignora sin abortar la sincronización
      }
    }

    const inserted = await this.pending.insertMany(valid);
    const created = inserted.length;

    // Solo se notifica cuando hay pagos realmente NUEVOS (no duplicados).
    if (created > 0) {
      await this.notifyNewPayments(inserted);
      await this.notifyPush(inserted);
    }

    return { ok: true, scanned: res.scanned, detected: res.candidates.length, created };
  }

  /** Destino del admin: Ajustes primero, con respaldo al chat id del entorno. */
  async resolveChatId() {
    try {
      const settings = this.getSettings ? await this.getSettings.execute() : null;
      const fromSettings = String((settings && settings.telegramChatId) || "").replace(/\D/g, "");
      if (fromSettings) return fromSettings;
    } catch {
      // Ajustes no disponibles: se usa el respaldo del entorno.
    }
    return String(this.telegramChatId || "").replace(/\D/g, "");
  }

  /**
   * Envía a Telegram un aviso INDIVIDUAL por cada pago Nequi recién detectado,
   * con el nombre de quien pagó y botones para conciliar/descartar sin abrir la
   * app. Un mensaje por pago (antes se agrupaban en uno solo) para evitar errores
   * al gestionar varios en bloque. Nunca lanza: un fallo de notificación no debe
   * romper la sincronización de correos.
   */
  async notifyNewPayments(items) {
    if (!this.sendTelegram || !this.sendTelegram.enabled) return;
    let to;
    try {
      to = await this.resolveChatId();
    } catch (err) {
      this.log.error("[Nequi] No se pudo resolver el chat de Telegram:", err?.message || err);
      return;
    }
    if (!to) return;

    // Un mensaje por pago, cada uno con su propia fila [Gestionar] / 🚫.
    for (const p of items) {
      try {
        const text = [
          "🏦 *Nequi* — pago nuevo por asignar",
          "",
          `• *${formatCOP(p.amount)}* — ${payerLabel(p)} · ${when(p)}`,
          "",
          "Toca *Gestionar* para asignarlo a un carro y elegir el día, o 🚫 para descartarlo.",
        ].join("\n");

        const buttons = p.id
          ? [{ row: [{ id: `nq:ok:${p.id}`, title: "Gestionar" }, { id: `nq:no:${p.id}`, title: "🚫" }] }]
          : null;

        if (buttons) {
          await this.sendTelegram.execute({ kind: "buttons", to, text, buttons });
        } else {
          await this.sendTelegram.execute({ kind: "text", to, text });
        }
      } catch (err) {
        this.log.error("[Nequi] No se pudo notificar un pago por Telegram:", err?.message || err);
      }
    }
  }

  /**
   * Push (FCM) a todos los dispositivos registrados cuando se detecta un pago
   * Nequi nuevo. Envía UN push por cada pago (antes se agrupaban en uno solo)
   * para evitar errores al gestionar varios en bloque. Respeta el interruptor
   * global y la categoría "Pagos" de Ajustes. Nunca lanza: un fallo de push no
   * debe romper la sincronización de correos.
   */
  async notifyPush(items) {
    if (!this.fcm || !this.fcm.enabled || !this.devices) return;
    try {
      const s = this.getSettings ? await this.getSettings.execute() : null;
      if (s && (s.pushEnabled === false || s.pushPayments === false)) return;
      const devices = await this.devices.findAll();
      if (!devices.length) return;

      // Un push por pago, cada uno con su propio título/cuerpo.
      for (const p of items) {
        try {
          const title = "💰 Pago detectado";
          const body = `${payerLabel(p)} — ${formatCOP(p.amount)}`;
          const data = { type: "nequi", pendingId: p.id || "" };
          for (const d of devices) {
            const r = await this.fcm.send(d.token, { title, body, data, platform: d.platform });
            if (r && r.code === "messaging/registration-token-not-registered") {
              await this.devices.removeByToken(d.token);
            }
          }
        } catch (err) {
          this.log.error("[Nequi] No se pudo notificar un pago por push:", err?.message || err);
        }
      }
    } catch (err) {
      this.log.error("[Nequi] No se pudo notificar por push:", err?.message || err);
    }
  }
}

export class ListPendingPaymentsUseCase {
  constructor({ pendingPaymentRepository }) {
    this.pending = pendingPaymentRepository;
  }
  async execute({ status = "pending" } = {}) {
    const list = await this.pending.findAll({ status: status === "all" ? undefined : status });
    return list.map((p) => p.toJSON());
  }
}

// Aprueba un pendiente: crea el pago real asignado al carro y fecha elegidos.
// Un mismo pago Nequi puede cubrir varias tarifas (días), por eso acepta
// `allocations: [{ date, amount }]` (un registro de pago por día). Si no se
// envían, se registra un único pago con el monto total y la fecha indicada.
export class ApprovePendingPaymentUseCase {
  constructor({ pendingPaymentRepository, addPaymentUseCase }) {
    this.pending = pendingPaymentRepository;
    this.addPayment = addPaymentUseCase;
  }
  async execute({ id, carId, date, note, allocations }) {
    if (!validOid(id)) throw new ValidationError("Pago pendiente inválido");

    const pending = await this.pending.findById(id);
    if (!pending) throw new NotFoundError("El pago pendiente no existe");
    if (pending.status !== "pending") throw new ConflictError("Este pago ya fue procesado");

    const finalNote = (typeof note === "string" && note.trim())
      ? note.trim().slice(0, MAX_NOTE)
      : `Nequi · ${payerLabel(pending)}`.slice(0, MAX_NOTE);

    const list = (Array.isArray(allocations) && allocations.length)
      ? allocations
      : [{ date, amount: pending.amount }];

    const payments = [];
    for (const a of list) {
      if (!DATE_RE.test(String((a && a.date) || ""))) throw new ValidationError("Fecha inválida (YYYY-MM-DD)");
      const amount = Math.round(Number(a && a.amount));
      if (!Number.isFinite(amount) || amount <= 0) throw new ValidationError("Monto inválido en la asignación");
      payments.push(await this.addPayment.execute({ carId, date: a.date, amount, note: finalNote }));
    }

    pending.status = "approved";
    pending.approvedPaymentId = payments[0].id;
    await this.pending.update(pending);

    return {
      ok: true,
      payment: payments.length === 1 ? payments[0].toJSON() : undefined,
      payments: payments.map((p) => p.toJSON()),
      pending: pending.toJSON(),
    };
  }
}

export class DismissPendingPaymentUseCase {
  constructor({ pendingPaymentRepository }) {
    this.pending = pendingPaymentRepository;
  }
  async execute({ id }) {
    if (!validOid(id)) throw new ValidationError("Pago pendiente inválido");
    const pending = await this.pending.findById(id);
    if (!pending) throw new NotFoundError("El pago pendiente no existe");
    if (pending.status !== "pending") throw new ConflictError("Este pago ya fue procesado");

    pending.status = "dismissed";
    await this.pending.update(pending);
    return { ok: true };
  }
}
