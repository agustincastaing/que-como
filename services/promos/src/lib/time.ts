// Fechas en hora de Argentina (UTC-3 todo el año, sin horario de verano).

const ART_OFFSET_MS = 3 * 60 * 60 * 1000;

/** "2026-11-01" para un instante, en hora de Argentina. */
export function artDate(at: Date | number = Date.now()): string {
  const ms = typeof at === "number" ? at : at.getTime();
  return new Date(ms - ART_OFFSET_MS).toISOString().slice(0, 10);
}

/** Suma días a una fecha "YYYY-MM-DD". */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

export function monthEnd(date: string): string {
  return addDays(addMonths(monthStart(date), 1), -1);
}

/** Valida "YYYY-MM-DD" real (no 2026-02-30). */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function isoDate(y: number, m: number, d: number): string | null {
  const s = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isIsoDate(s) ? s : null;
}

/**
 * Fin de vigencia de un timestamp: si cae justo a medianoche (ART o UTC), es el
 * límite exclusivo y la vigencia termina el día anterior. Carrefour y ChangoMás
 * guardan `active_to: "2026-12-01T00:00:00+00:00"` para "hasta el 30/11".
 */
export function inclusiveEndFromTimestamp(ms: number): string {
  const art = new Date(ms - ART_OFFSET_MS);
  const artMidnight = art.getUTCHours() === 0 && art.getUTCMinutes() === 0;
  const utc = new Date(ms);
  const utcMidnight = utc.getUTCHours() === 0 && utc.getUTCMinutes() === 0;
  if (utcMidnight) return addDays(utc.toISOString().slice(0, 10), -1);
  if (artMidnight) return addDays(art.toISOString().slice(0, 10), -1);
  return art.toISOString().slice(0, 10);
}

/** Inicio de vigencia de un timestamp: la fecha de calendario de la fuente. */
export function startFromTimestamp(ms: number): string {
  const utc = new Date(ms);
  // "2026-11-01T00:00:00+00:00" es "desde el 1/11" aunque en ART sean las 21 h del 31/10.
  if (utc.getUTCHours() === 0 && utc.getUTCMinutes() === 0) return utc.toISOString().slice(0, 10);
  return artDate(ms);
}
