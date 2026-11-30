/**
 * Servicio de dominio: programación de tarifas por fecha (historial de tarifas).
 *
 * Un carro puede cambiar de tarifa con el tiempo (por ejemplo, al entregarlo a
 * otro conductor a otro precio). Se guarda una lista de entradas `{ desde, valor }`
 * ordenadas por fecha; cada día se cobra con la tarifa VIGENTE ese día: la de la
 * entrada más reciente cuya `desde` sea ≤ al día.
 *
 * Lógica PURA (sin DB). La comparten el detalle de deuda, las métricas, la
 * cobranza, el estado de cuenta y el registro de pagos.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const safeNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const cmpDate = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const validEntry = (t) =>
  t && DATE_RE.test(t.desde || "") && Number.isFinite(Number(t.valor)) && Number(t.valor) >= 0;

/**
 * Normaliza el historial: descarta entradas inválidas, redondea, ordena
 * ascendente y elimina duplicados de fecha (gana la última). Devuelve [] cuando
 * no hay historial.
 */
export function normalizeRateSchedule(tarifas) {
  const list = (Array.isArray(tarifas) ? tarifas : [])
    .filter(validEntry)
    .map((t) => ({ desde: t.desde, valor: Math.round(Number(t.valor)) }))
    .sort((a, b) => cmpDate(a.desde, b.desde));

  const out = [];
  list.forEach((e) => {
    const last = out[out.length - 1];
    if (last && last.desde === e.desde) out[out.length - 1] = e;
    else out.push(e);
  });
  return out;
}

/**
 * Tarifa vigente para una fecha: la última entrada con `desde` ≤ fecha. Si la
 * fecha es anterior a la primera entrada (no hay dato) se devuelve `fallbackRate`.
 */
export function rateOnDate(date, schedule, fallbackRate) {
  if (!Array.isArray(schedule) || schedule.length === 0) return safeNum(fallbackRate);
  if (date < schedule[0].desde) return safeNum(fallbackRate);
  let val = schedule[0].valor;
  for (const e of schedule) {
    if (e.desde <= date) val = e.valor;
    else break;
  }
  return val;
}

/**
 * Resolver `(fecha) => tarifa` para un carro. Usa `car.tarifas`; si no hay
 * historial, cae a la tarifa única `car.rate` (compatibilidad con carros viejos).
 */
export function makeRateResolver(car = {}) {
  const schedule = normalizeRateSchedule(car.tarifas);
  if (schedule.length === 0) {
    const r = safeNum(car.rate);
    return () => r;
  }
  return (date) => rateOnDate(date, schedule, car.rate);
}

/** Agrega o reemplaza la tarifa con vigencia `desde`. Devuelve un historial nuevo. */
export function upsertRateEntry(schedule, { desde, valor }) {
  const map = new Map((Array.isArray(schedule) ? schedule : []).map((e) => [e.desde, e.valor]));
  map.set(desde, Math.round(Number(valor)));
  return [...map.entries()]
    .map(([d, v]) => ({ desde: d, valor: v }))
    .sort((a, b) => cmpDate(a.desde, b.desde));
}

/** Elimina la tarifa con vigencia `desde`. Devuelve un historial nuevo. */
export function removeRateEntry(schedule, desde) {
  return (Array.isArray(schedule) ? schedule : []).filter((e) => e.desde !== desde);
}

/**
 * Programa la tarifa `valor` a partir de `desde`, conservando la tarifa previa.
 *
 * Si el carro aún no tiene historial, se materializa la tarifa anterior
 * (`prevValue`) desde `startDate` para que los días ya transcurridos mantengan su
 * valor. Sin esto, añadir solo la nueva tarifa repreciaría hacia atrás todos los
 * días anteriores.
 */
export function setRateFrom(schedule, { desde, valor, prevValue, startDate }) {
  let out = normalizeRateSchedule(schedule);
  if (out.length === 0 && startDate && DATE_RE.test(startDate) && startDate < desde) {
    out = [{ desde: startDate, valor: Math.round(safeNum(prevValue)) }];
  }
  return upsertRateEntry(out, { desde, valor });
}
