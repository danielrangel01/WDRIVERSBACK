/**
 * Utilidades de fecha en la zona horaria del negocio.
 *
 * El servidor suele correr en UTC, pero para el negocio "hoy" es la fecha
 * local (por defecto America/Bogota, UTC-5). Nunca uses
 * `new Date().toISOString().slice(0, 10)` para calcular "hoy": entre las
 * ~19:00 y las 23:59 de Bogotá en UTC ya es el día siguiente y el sistema
 * mostraría/registraría una fecha adelantada.
 */

export const APP_TIMEZONE = process.env.REMINDER_TZ || "America/Bogota";

/** Fecha local YYYY-MM-DD para un instante (por defecto ahora) y zona horaria. */
export function localDate(date = new Date(), timeZone = APP_TIMEZONE) {
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }).format(d);
  } catch (_) {
    return d.toISOString().slice(0, 10);
  }
}

/** "Hoy" (YYYY-MM-DD) en la zona horaria del negocio. */
export function todayLocal(timeZone = APP_TIMEZONE) {
  return localDate(new Date(), timeZone);
}
