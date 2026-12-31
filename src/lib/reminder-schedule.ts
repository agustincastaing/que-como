// Which reminders go out, and when. Pure: no storage, no native calls (notifications.ts does both).
//
// One a day at most, counting every kind, and a quota per week: the shopping («comprar» on the best day, or
// «lista», and a «comprar» that turns up after it), one to plan the next week and two about meals. A phone that never opens the app
// again gets the ones of its week, one last nudge a week later, and then silence.
//
// The app can only schedule while it's open, so every launch chooses again. What already went out has to
// count: without the log, opening the app at 13:00 after the 12:30 one would schedule another for 18:00.

import { addDays, dayDate, daysBetween, isoDay, mondayOf } from "./calendar";
import { ingredientsById, recipesById } from "./catalog";
import { planDate } from "./derive";
import { formatMinutes } from "./format";
import type { Plan, PlannedMeal, Protein, Recipe } from "./types";
import { nextWeekStart } from "./weeks";

export type ReminderKind = "pedido" | "planear" | "comprar" | "lista" | "freezer" | "cocinar" | "ultimo";

/** The best day to shop, worked out while the app was open (promos/buy-day.ts). */
export interface BuyDay {
  /** The days worth the same, earliest first. */
  days: string[];
  title: string;
  body: string;
  /** What it was worked out for: a change of any of them makes it untrue. */
  store: string;
  wallet: string;
  promos: string[];
}

export interface ReminderSpec {
  kind: ReminderKind;
  date: Date;
  title: string;
  body: string;
  url: string;
  /** `startDate` of the plan it is about (a week rebuilt keeps it). */
  week: string;
  buy?: BuyDay;
}

/** One reminder scheduled: gone out once `at` is past. */
export interface LogEntry {
  kind: ReminderKind;
  at: number;
  week: string;
  buy?: BuyDay;
}

/** Usually four; five when the best day turns up after the list was announced. */
export const MAX_PER_WEEK = 5;
const MEALS_PER_WEEK = 2;
/** Long enough to know what this week and the last one had. The last nudge is remembered longer: it promises silence. */
export const LOG_TTL_MS = 14 * 86_400_000;
const LAST_TTL_MS = 365 * 86_400_000;
const SOON_MS = 60_000;

const at = (day: string, hour: number, minute = 0) => {
  const d = dayDate(day);
  d.setHours(hour, minute, 0, 0);
  return d;
};
const dayOf = (ms: number) => isoDay(new Date(ms));
const isMeal = (k: ReminderKind) => k === "freezer" || k === "cocinar";
const isShopping = (k: ReminderKind) => k === "comprar" || k === "lista";

/** What thaws, as the question's subject, and its "pasalo/pasala". */
const FROZEN: Partial<Record<Protein, [string, string]>> = {
  vacuna: ["¿La carne está", "Pasala"],
  cerdo: ["¿La carne está", "Pasala"],
  pollo: ["¿El pollo está", "Pasalo"],
  pescado: ["¿El pescado está", "Pasalo"],
  mariscos: ["¿Los mariscos están", "Pasalos"],
};

/** From the butcher or the fishmonger: the tuna of a tart comes in a tin. */
function frozenOf(r: Recipe): [string, string] | undefined {
  const fresh = r.ingredients.some((i) => ["carniceria", "pescaderia"].includes(ingredientsById.get(i.ingredientId)?.category ?? ""));
  return fresh ? FROZEN[r.protein] : undefined;
}

/** Whether the week cooks something that may be in the freezer (what the offer promises). */
export function thaws(meals: readonly Pick<PlannedMeal, "recipeId" | "fromLeftovers">[]): boolean {
  return meals.some((m) => {
    const r = m.fromLeftovers ? undefined : recipesById.get(m.recipeId);
    return !!r && !!frozenOf(r);
  });
}

/** Days of `plan` with something to eat, from `day` on. */
function daysAhead(plan: Plan, day: string): number {
  return new Set(plan.meals.map((m) => addDays(plan.startDate, m.day)).filter((d) => d >= day)).size;
}

/** Whether shopping on `day` still feeds something: two days of the week, or all of a shorter one. */
export function worthShopping(plan: Plan, day: string): boolean {
  return daysAhead(plan, day) >= Math.min(2, new Set(plan.meals.map((m) => m.day)).size);
}

/** What's left to eat from `day` on: "las 5 cenas", "los 3 almuerzos", "las 14 comidas". */
function mealsFrom(plan: Plan, day: string): string {
  const left = plan.meals.filter((m) => addDays(plan.startDate, m.day) >= day);
  const lunches = left.filter((m) => m.meal === "almuerzo").length;
  const dinners = left.length - lunches;
  if (lunches && dinners) return `las ${left.length} comidas`;
  if (lunches) return lunches === 1 ? "el almuerzo" : `los ${lunches} almuerzos`;
  return dinners === 1 ? "la cena" : `las ${dinners} cenas`;
}

/** `linked` false for a week that's no longer the plan: its recipes open without the slot. */
function mealSpecs(plan: Plan, { linked, thawFrom, keeps }: { linked: boolean; thawFrom: number; keeps: (at: Date) => boolean }): ReminderSpec[] {
  const out: ReminderSpec[] = [];
  const onlyLunch = plan.meals.every((m) => m.meal === "almuerzo");
  for (const m of plan.meals) {
    const r = m.fromLeftovers ? undefined : recipesById.get(m.recipeId);
    if (!r) continue;
    const day = addDays(plan.startDate, m.day);
    const spec = { url: linked ? `/receta/${m.recipeId}?dia=${m.day}&comida=${m.meal}` : `/receta/${m.recipeId}`, week: plan.startDate };
    const frozen = frozenOf(r);
    // The night before: ten hours in the fridge don't thaw a chicken. And never before the shopping was brought up.
    const eve = at(addDays(day, -1), 20);
    if (frozen && eve.getTime() > thawFrom) {
      out.push({ ...spec, kind: "freezer", date: eve, title: `${frozen[0]} en el freezer?`, body: `Mañana hay ${r.name}. ${frozen[1]} esta noche a la heladera.` });
    }
    const cook = m.meal === "cena" ? at(day, 18) : at(day, 10, 30);
    if ((m.meal === "cena" || onlyLunch) && keeps(cook)) {
      const doubles = m.meal === "cena" && plan.meals.some((x) => x.day === m.day + 1 && x.meal === "almuerzo" && x.fromLeftovers);
      out.push({
        ...spec,
        kind: "cocinar",
        date: cook,
        title: `Hoy: ${r.name}`,
        body: doubles ? "Hacé el doble: mañana almorzás las sobras." : `Lleva ${formatMinutes(r.timeMinutes)}. ${linked && m.day % 2 ? "Si querés otra cosa, la cambiás en un toque." : "Tocá para verla paso a paso."}`,
      });
    }
  }
  return out;
}

export interface ScheduleInput {
  plan: Plan | null;
  /** What's left of the previous week while `plan` waits to start. */
  tail: Plan | null;
  /** The week's list already went to the store. */
  shopped: boolean;
  buy: BuyDay | null;
  /** The reminder the person asked for («Recordámelo…»): it always goes out, and takes its day. */
  asked: ReminderSpec | null;
  log: readonly LogEntry[];
}

/** The reminders to have scheduled from `now` on, in order. */
export function chooseReminders({ plan, tail, shopped, buy, asked, log }: ScheduleInput, now = new Date()): ReminderSpec[] {
  const soon = now.getTime() + SOON_MS;
  const today = isoDay(now);
  const gone = log.filter((e) => e.at <= now.getTime());
  const coming = log.filter((e) => e.at > now.getTime());
  // Noted with the week it was asked in: once gone, it still counts as that week's shopping.
  const chosen: ReminderSpec[] = asked && asked.date.getTime() > soon ? [{ ...asked, week: plan?.startDate ?? asked.week }] : [];
  if (!plan?.meals.length) return chosen;

  const taken = () => [...gone, ...chosen.map((r) => ({ kind: r.kind, at: r.date.getTime(), week: r.week }))].map((e) => ({ ...e, day: dayOf(e.at) }));
  const add = (r: ReminderSpec): boolean => {
    // One about to go out isn't taken back because the app was opened that very minute.
    const due = coming.some((e) => e.kind === r.kind && e.at === r.date.getTime());
    if (r.date.getTime() <= (due ? now.getTime() : soon)) return false;
    const day = isoDay(r.date);
    const all = taken();
    if (all.some((e) => e.day === day)) return false;
    const week = all.filter((e) => e.kind !== "pedido" && mondayOf(e.day) === mondayOf(day));
    if (week.length >= MAX_PER_WEEK) return false;
    if (isMeal(r.kind)) {
      if (week.filter((e) => isMeal(e.kind)).length >= MEALS_PER_WEEK) return false;
      if (all.some((e) => isMeal(e.kind) && Math.abs(daysBetween(e.day, day)) === 1)) return false;
    }
    chosen.push(r);
    return true;
  };
  const week = plan.startDate;

  // Plan the next one: the evening before it would start. Worked out from the plan's first day, not from
  // today: for a week that hasn't started, `nextWeekStart` answers with that same week.
  const eve = addDays(isoDay(nextWeekStart(plan, planDate(plan, 0))), -1);
  const next = { kind: "planear" as const, title: "¿Armamos la semana que viene?", body: "En dos minutos tenés las comidas y la lista del súper.", url: "/semana", week };
  if (!add({ ...next, date: at(eve, 18, 30) }) && asked && isoDay(asked.date) === eve) add({ ...next, date: at(addDays(eve, -1), 18, 30) });

  // The shopping, until it's done: the best day once, even after the list was announced; the list once, without it.
  const said = (kind: ReminderKind) => gone.some((e) => e.kind === kind && e.week === week);
  // «Recordámelo» is about this same shopping: the day they chose, not another reminder of it.
  const end = addDays(week, Math.max(...plan.meals.map((m) => m.day)));
  const theirs = chosen.some((r) => r.kind === "pedido" && isoDay(r.date) <= end) || gone.some((e) => e.kind === "pedido" && (e.week === week || (!e.week && dayOf(e.at) >= addDays(week, -1) && dayOf(e.at) <= end)));
  if (!shopped && !theirs && !said("comprar")) {
    const keep = (kind: ReminderKind) => coming.find((e) => e.kind === kind && e.week === week);
    const kept = keep("comprar");
    const days = (buy?.days ?? []).filter((d) => worthShopping(plan, d) && at(d, 10).getTime() > soon);
    // The day already scheduled stays while it's still as good: the same promo every day must not push it back at every launch.
    const day = days.find((d) => kept && dayOf(kept.at) === d) ?? days[0];
    const bought = !!buy && !!day && add({ kind: "comprar", date: at(day, 10), title: buy.title, body: buy.body, url: "/compras", week, buy });
    if (!bought && !said("lista")) {
      const listed = keep("lista");
      const tomorrow = addDays(today, 1);
      const before = addDays(week, -1);
      const on = listed ? dayOf(listed.at) : before > tomorrow ? before : tomorrow;
      if (worthShopping(plan, on)) {
        add({ kind: "lista", date: at(on, 12, 30), title: "La lista del súper ya está armada", body: `Todo para ${mealsFrom(plan, on)} ${on > week ? "que quedan" : "de la semana"}. Llevala al carrito en un toque.`, url: "/compras", week });
      }
    }
  }

  // Two meals a week, one of each kind when there is, the soonest first.
  const shopping = Math.min(Infinity, ...taken().filter((e) => (isShopping(e.kind) && e.week === week) || (theirs && e.kind === "pedido")).map((e) => e.at));
  // Not today's dish, which is on the screen of someone who has the app open, unless it was already coming.
  const keeps = (d: Date) => isoDay(d) > today || coming.some((e) => e.kind === "cocinar" && e.at === d.getTime());
  const meals = [...(tail ? mealSpecs(tail, { linked: false, thawFrom: 0, keeps }) : []), ...mealSpecs(plan, { linked: true, thawFrom: shopped ? 0 : shopping, keeps })].sort((a, b) => a.date.getTime() - b.date.getTime());
  for (const monday of new Set(meals.map((r) => mondayOf(isoDay(r.date))))) {
    const these = meals.filter((r) => mondayOf(isoDay(r.date)) === monday);
    for (const kind of ["freezer", "cocinar"] as const) {
      if (!taken().some((e) => e.kind === kind && mondayOf(e.day) === monday)) these.some((r) => r.kind === kind && add(r));
    }
    for (const r of these) add(r);
  }

  // One last nudge, a week after the first went unanswered. Then silence, until another week is planned.
  if (!gone.some((e) => e.kind === "ultimo" && e.week === week)) {
    const last = { kind: "ultimo" as const, title: "¿Armamos otra semana?", body: "Con lo que ya nos contaste, son dos minutos.", url: "/semana", week };
    const planned = coming.find((e) => e.kind === "ultimo" && e.week === week);
    let on = planned ? dayOf(planned.at) : addDays(eve, 7);
    // Back long after the week ended, and nothing planned: the next Sunday.
    if (at(on, 18, 30).getTime() <= soon) on = addDays(mondayOf(addDays(today, 1)), 6);
    add({ ...last, date: at(on, 18, 30) });
  }
  return chosen.sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** The log after scheduling `chosen`: what already went out (while it's recent) and what is coming. */
export function nextLog(log: readonly LogEntry[], chosen: readonly ReminderSpec[], now = new Date()): LogEntry[] {
  const t = now.getTime();
  return [
    ...log.filter((e) => e.at <= t && t - e.at < (e.kind === "ultimo" ? LAST_TTL_MS : LOG_TTL_MS)),
    ...chosen.map((r) => ({ kind: r.kind, at: r.date.getTime(), week: r.week, ...(r.buy ? { buy: r.buy } : {}) })),
  ];
}

const KINDS: readonly ReminderKind[] = ["pedido", "planear", "comprar", "lista", "freezer", "cocinar", "ultimo"];
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string");

/** The log as stored, dropping what can't be read. */
export function parseLog(raw: string | null): LogEntry[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(list)) return [];
    return (list as Partial<LogEntry>[]).flatMap((e) => {
      if (!e || !KINDS.includes(e.kind!) || typeof e.at !== "number" || !Number.isFinite(e.at) || typeof e.week !== "string") return [];
      const b = e.buy;
      const buy = b && strings(b.days) && strings(b.promos) && [b.title, b.body, b.store, b.wallet].every((s) => typeof s === "string") ? b : undefined;
      return [{ kind: e.kind!, at: e.at, week: e.week, ...(buy ? { buy } : {}) }];
    });
  } catch {
    return [];
  }
}

