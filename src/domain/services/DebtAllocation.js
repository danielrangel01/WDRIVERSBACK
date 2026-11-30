/**
 * Servicio de dominio: asignación de pagos a días cobrables y antigüedad (aging).
 * Lógica PURA (sin DB). Lo comparten el detalle de deuda por carro y el motor de cobranza.
 *
 * Modelo:
 *   - El día de inicio SÍ cobra; los días cobrables van de startDate a hoy,
 *     excluyendo los días no trabajados (offDays).
 *   - Cada día se cobra con la tarifa VIGENTE ese día (historial de tarifas). El
 *     segundo argumento puede ser un número (tarifa única) o una función
 *     `(fecha) => tarifa` (ver RateSchedule.makeRateResolver).
 *   - Cada pago se aplica al día cobrable MÁS CERCANO a la fecha del pago que aún
 *     tenga saldo pendiente (en el caso normal: su propio día). Si ese día ya está
 *     cubierto o no es cobrable, el sobrante cubre el día impago más cercano.
 *     Un día queda "pagado" si el acumulado cubre su tarifa, "parcial" si cubre
 *     una parte, o "sin pagar" si no recibe nada.
 *   - El total asignado es siempre min(total cobrable, total pagado): la deuda total
 *     no cambia, solo se reparte entre los días.
 */

const safeNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const dayDiff = (from, to) => Math.round((new Date(to) - new Date(from)) / 86400000);

/** Días cobrables de un carro: startDate → today, sin los días no trabajados. */
export function buildBillableDays(startDate, today, offDaySet = new Set()) {
  if (!startDate) return [];
  const days = [];
  const cursor = new Date(startDate); // el día de inicio SÍ cobra
  const end = new Date(today);
  while (cursor <= end) {
    const ymd = cursor.toISOString().slice(0, 10);
    if (!offDaySet.has(ymd)) days.push(ymd);
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

/**
 * Reparte los pagos sobre los días cobrables: cada pago cubre el día con saldo
 * MÁS CERCANO a su fecha (normalmente su propio día). El sobrante de un pago
 * (día ya cubierto, día no trabajado o sobrepago) pasa al día impago más cercano.
 * `payments` debe venir ordenado ascendente por fecha (y createdAt como desempate).
 * Devuelve una fila por día con: paid, partial, paidAmount, remaining.
 */
export function allocatePayments(billableDates, rate, payments = [], offDayMap = new Map()) {
  const EPS = 0.001;
  // `rate` puede ser una tarifa única o un resolver `(fecha) => tarifa`.
  const rateAt = typeof rate === "function" ? rate : () => safeNum(rate);
  const rows = billableDates.map((date) => {
    const off = offDayMap.get(date);
    const amount = safeNum(rateAt(date));
    return {
      date,
      amount,
      paid: false,
      partial: false,
      paidAmount: 0,
      remaining: amount,
      offDayReason: (off && off.reason) || null,
      offDayDetail: (off && off.detail) || null,
    };
  });

  const times = rows.map((r) => new Date(r.date).getTime());

  // Día con saldo pendiente más cercano a la fecha del pago.
  const nearestUnfilled = (time) => {
    let best = -1;
    let bestDiff = Infinity;
    for (let i = 0; i < rows.length; i += 1) {
      if (rows[i].remaining <= EPS) continue;
      const diff = Math.abs(times[i] - time);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = i;
      }
    }
    return best;
  };

  for (const p of payments) {
    let left = safeNum(p.amount);
    const time = new Date(p.date).getTime();
    // Cada vuelta cubre un día completo (salvo la última, que puede quedar parcial).
    for (let guard = 0; left > EPS && guard <= rows.length; guard += 1) {
      const i = nearestUnfilled(time);
      if (i < 0) break; // no quedan días con saldo
      const take = Math.min(left, rows[i].remaining);
      rows[i].paidAmount += take;
      rows[i].remaining -= take;
      left -= take;
    }
  }

  return rows.map((row) => {
    const amount = row.amount;
    const paid = amount > 0 && row.paidAmount >= amount - EPS;
    return {
      date: row.date,
      amount,
      paid,
      partial: !paid && row.paidAmount > EPS,
      paidAmount: row.paidAmount,
      remaining: Math.max(0, amount - row.paidAmount),
      offDayReason: row.offDayReason,
      offDayDetail: row.offDayDetail,
    };
  });
}

/** Tramos de antigüedad de la deuda (mora). */
export const AGING_BUCKETS = [
  { key: "current", label: "0-7 días", minDays: 0, maxDays: 7 },
  { key: "d8_15", label: "8-15 días", minDays: 8, maxDays: 15 },
  { key: "d16_30", label: "16-30 días", minDays: 16, maxDays: 30 },
  { key: "d30plus", label: "+30 días", minDays: 31, maxDays: Infinity },
];

/**
 * Agrupa los días impagos por antigüedad (días transcurridos desde la fecha del día).
 * Usa `remaining` para que un día parcial aporte solo lo que falta.
 */
export function ageBuckets(unpaidRows, today) {
  const out = {};
  AGING_BUCKETS.forEach((b) => { out[b.key] = { amount: 0, days: 0 }; });
  unpaidRows.forEach((row) => {
    const age = dayDiff(row.date, today);
    const b = AGING_BUCKETS.find((x) => age >= x.minDays && age <= x.maxDays) || AGING_BUCKETS[0];
    out[b.key].amount += safeNum(row.remaining);
    out[b.key].days += 1;
  });
  return out;
}

export { dayDiff };
