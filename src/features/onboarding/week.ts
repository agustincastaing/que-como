// The days the onboarding plans: a run of days inside one week, Monday to
// Sunday, like a calendar on the fridge. This week (from today on) or the next
// one. Pure: no React, no storage.

import { addDays, dayDate, daysBetween, ISO_DAY, mondayOf, WEEKDAY_WORDS, weekdayOf } from "@/lib/calendar";

export interface DayRun {
  /** First planned day (ISO). */
  start: string;
  /** Planned days from `start`, 1..7, never past that week's Sunday. */
  days: number;
}

/** 0 for Monday … 6 for Sunday. */
export function mondayIndex(iso: string): number {
  return (weekdayOf(iso) + 6) % 7;
}

/** Days from `iso` to its week's Sunday, both included. */
export function daysToSunday(iso: string): number {
  return 7 - mondayIndex(iso);
}

export function nextMonday(today: string): string {
  return addDays(mondayOf(today), 7);
}

/**
 * Where a new week goes: the rest of this one from today, or the whole next one
 * when this one has too little left (a Saturday or a Sunday, for five days).
 */
export function defaultRun(days: number, today: string): DayRun {
  const want = Math.min(7, Math.max(1, Math.round(days)));
  const left = daysToSunday(today);
  if (left >= Math.min(want, 3)) return { start: today, days: Math.min(want, left) };
  return { start: nextMonday(today), days: want };
}

/**
 * A saved run that still makes sense (not past, this week or the next, inside its week), or the
 * default one for `want` days. A run already under way (resumed days later) keeps its last day from today.
 */
export function fitRun(start: string | undefined, days: number, today: string, want = days): DayRun {
  if (start && ISO_DAY.test(start) && Number.isInteger(days) && days >= 1 && days <= daysToSunday(start)) {
    const ahead = daysBetween(today, start);
    if (ahead >= 0 && mondayOf(start) <= nextMonday(today)) return { start, days };
    const left = days + ahead;
    if (ahead < 0 && left >= 1) return { start: today, days: left };
  }
  return defaultRun(want, today);
}

/** Which of the two weeks a run is in. */
export function runWeek(run: Pick<DayRun, "start">, today: string): "esta" | "proxima" {
  return mondayOf(run.start) === mondayOf(today) ? "esta" : "proxima";
}

/**
 * The other week with the household's `want` days: the next one from Monday,
 * this one from today (and up to Sunday at the latest).
 */
export function switchWeek(to: "esta" | "proxima", today: string, want: number): DayRun {
  if (to === "proxima") return { start: nextMonday(today), days: want };
  return { start: today, days: Math.min(want, daysToSunday(today)) };
}

/**
 * The household's full week after picking `run`: a run from Monday says it; a run cut short by the
 * week (it started after Monday) only says it when it's longer than what they had.
 */
export function weekDaysAfter(run: DayRun, before: number): number {
  return mondayIndex(run.start) === 0 ? run.days : Math.max(before, run.days);
}

/** What a tap on `day` does to the run (tapDay), for the day's VoiceOver hint. */
export type TapEffect = "desde" | "hasta" | "sacar" | "nada";

export function tapEffect(run: DayRun, day: string): TapEffect {
  const at = daysBetween(run.start, day);
  if (at < 0) return "desde";
  if (at >= run.days) return "hasta";
  if (run.days === 1) return "nada";
  if (at === 0 || at === run.days - 1) return "sacar";
  return "hasta";
}

/**
 * A tap on a day of the week, always one step from what's on screen: a day
 * before the run starts it there, a day after it (or inside it) ends it there,
 * and either end of the run takes that day off. The run is never empty.
 */
export function tapDay(run: DayRun, day: string): DayRun {
  const at = daysBetween(run.start, day);
  switch (tapEffect(run, day)) {
    case "desde":
      return { start: day, days: run.days - at };
    case "hasta":
      return { start: run.start, days: at + 1 };
    case "sacar":
      return at === 0 ? { start: addDays(run.start, 1), days: run.days - 1 } : { start: run.start, days: run.days - 1 };
    default:
      return run;
  }
}

/** The 7 days the row shows: Monday to Sunday of the run's week. */
export function weekDays(run: Pick<DayRun, "start">): string[] {
  const monday = mondayOf(run.start);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** "miércoles 18" */
export function dayWord(iso: string): string {
  return `${WEEKDAY_WORDS[weekdayOf(iso)]} ${dayDate(iso).getDate()}`;
}

/**
 * "Desde hoy, miércoles 18, hasta el domingo 22." / "Del lunes 23 al viernes 27." / "Solo hoy." /
 * "Solo el lunes 23." `started`: a week already under way (editing), read as dates.
 */
export function runPhrase(run: DayRun, today: string, started = false): string {
  const last = addDays(run.start, run.days - 1);
  const ahead = daysBetween(today, run.start);
  const rel = started ? null : ahead === 0 ? "hoy" : ahead === 1 ? "mañana" : null;
  if (run.days === 1) return rel ? `Solo ${rel}.` : `Solo el ${dayWord(run.start)}.`;
  if (rel) return `Desde ${rel}, ${dayWord(run.start)}, hasta el ${dayWord(last)}.`;
  return `Del ${dayWord(run.start)} al ${dayWord(last)}.`;
}

/** "de hoy al domingo 22" / "del lunes 23 al viernes 27" / "para mañana" / "para el lunes 23" */
export function runSpan(run: DayRun, today: string): string {
  const last = addDays(run.start, run.days - 1);
  const ahead = daysBetween(today, run.start);
  const rel = ahead === 0 ? "hoy" : ahead === 1 ? "mañana" : null;
  if (run.days === 1) return rel ? `para ${rel}` : `para el ${dayWord(run.start)}`;
  return rel ? `de ${rel} al ${dayWord(last)}` : `del ${dayWord(run.start)} al ${dayWord(last)}`;
}

/** What cooking dinner for the next day's lunch saves in a week of both meals. The first lunch has no dinner before it: it's cooked too. */
export function extraPhrase(days: number): string {
  return days > 1 ? `Así cocinás ${days + 1} veces en vez de ${days * 2}: la cena alcanza para el almuerzo.` : "La cena alcanza para el almuerzo de mañana";
}
