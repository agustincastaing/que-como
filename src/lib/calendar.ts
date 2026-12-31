// Calendar days as "YYYY-MM-DD" strings, and the Spanish names of days and
// months. Pure: the planner, the pantry and the promo engine compare days as
// strings. The week and the pantry run on the phone's calendar (isoDay); "which
// day is it" for the promos is Argentina's (promoDay: the feed's days and
// weekdays are the stores'), whatever timezone the phone is set to. Arithmetic
// on a day string stays on the calendar.

import type { Weekday } from "./promos/types";

/** Two digits: 9 → "09". */
export const pad2 = (n: number) => String(n).padStart(2, "0");

/** The local calendar day of `d`. toISOString() would roll over to tomorrow after 21:00 in Argentina. */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export const PROMO_TIMEZONE = "America/Argentina/Buenos_Aires";
/** Argentina has had no daylight saving time since 2009: the fallback when Intl lacks timezones. */
const AR_OFFSET_MS = -3 * 3600_000;

let arFormat: Intl.DateTimeFormat | null | undefined;

/** The day it is in Argentina at instant `d` ("hoy" for the promos). */
export function promoDay(d: Date): string {
  if (arFormat === undefined) {
    try {
      arFormat = new Intl.DateTimeFormat("en-CA", { timeZone: PROMO_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });
    } catch {
      arFormat = null;
    }
  }
  const s = arFormat?.format(d);
  if (s && ISO_DAY.test(s)) return s;
  const t = new Date(d.getTime() + AR_OFFSET_MS);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** Today's local calendar day. */
export function todayIso(now = new Date()): string {
  return isoDay(now);
}

/** Local noon of a day: safe to add days to across DST changes. */
export function dayDate(iso: string): Date {
  return new Date(`${iso}T12:00:00`);
}

export function addDays(iso: string, n: number): string {
  const d = dayDate(iso);
  d.setDate(d.getDate() + n);
  return isoDay(d);
}

export function weekdayOf(iso: string): Weekday {
  return dayDate(iso).getDay() as Weekday;
}

/** Whole days from `a` to `b` (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((dayDate(b).getTime() - dayDate(a).getTime()) / 86_400_000);
}

/** The Monday of `iso`'s week: the key of a weekly cap. */
export function mondayOf(iso: string): string {
  const wd = weekdayOf(iso);
  return addDays(iso, wd === 0 ? -6 : 1 - wd);
}

/** `n` consecutive days from `from`. */
export function dayRange(from: string, n: number): string[] {
  return Array.from({ length: Math.max(0, n) }, (_, i) => addDays(from, i));
}

export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** By `Date.getDay()`: "Domingo" … "Sábado" (headings). */
export const WEEKDAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"] as const;
/** "domingo" … "sábado" (inside a sentence). */
export const WEEKDAY_WORDS = WEEKDAY_NAMES.map((w) => w.toLowerCase());
export const WEEKDAY_SHORT = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"] as const;
/** By `Date.getMonth()`. */
export const MONTH_NAMES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"] as const;
export const MONTH_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"] as const;

/** Stores reprice overnight: 06:00 in Argentina (UTC−3 all year, no daylight saving) is 09:00 UTC. */
const REPRICE_UTC_MS = 9 * 3600_000;
const DAY_MS = 24 * 3600_000;

/** The last overnight repricing at or before `now`: 06:00 Argentina today, or yesterday's before that hour. */
export function lastReprice(now: number): number {
  return Math.floor((now - REPRICE_UTC_MS) / DAY_MS) * DAY_MS + REPRICE_UTC_MS;
}
