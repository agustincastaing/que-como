// The week-to-week loop: the weeks already cooked (history), when to offer the
// next one and where it starts. Pure: no storage, no React. The cart tweaks a
// new week resets are `tweaksForNewWeek` (app-state.ts).
//
// Planning ahead keeps one plan in AppState. "Planear la que viene" archives
// the current week to `history` and makes the new one the plan, starting the
// day after the current one ends. Until then, the days left of the archived
// week are its `tailOf`: the week screen and the reminders still show them.

import { HISTORY_MAX } from "./app-state-schema";
import { catalog, recipesById } from "./catalog";
import { dayDate } from "./calendar";
import { planDate, todayIndex } from "./derive";
import { eligibleRecipes, fullWeekDays, quickEnough } from "./planner";
import type { Plan, Profile } from "./types";

/** "Planear la que viene" shows in the plan's last two days (and once it's over). */
const PLAN_AHEAD_DAYS = 2;

/** Index of the plan's last day. */
export function lastDay(plan: Pick<Plan, "meals">): number {
  return plan.meals.reduce((max, m) => Math.max(max, m.day), 0);
}

/** A plan that starts after today: planned ahead, nothing eaten yet. */
export function isUpcoming(plan: Pick<Plan, "startDate">, now = new Date()): boolean {
  return todayIndex(plan, now) < 0;
}

/** Every day of the plan has gone by. */
export function weekOver(plan: Plan, now = new Date()): boolean {
  return todayIndex(plan, now) > lastDay(plan);
}

/** Whether to offer the next week: the plan's last days, or after it ended. Never before it starts. */
export function canPlanNext(plan: Plan, now = new Date()): boolean {
  const t = todayIndex(plan, now);
  return t >= 0 && t > lastDay(plan) - PLAN_AHEAD_DAYS;
}

/**
 * First day of the next plan (local noon): the day after `plan` ends (the
 * next Monday for a week that ends before Sunday), or today if that has gone by. A plan that hasn't started is replaced in place,
 * so the next one keeps its start date.
 */
export function nextWeekStart(plan: Plan | null, now = new Date()): Date {
  const today = new Date(now);
  today.setHours(12, 0, 0, 0);
  if (!plan) return today;
  if (isUpcoming(plan, now)) return planDate(plan, 0);
  let after = planDate(plan, lastDay(plan) + 1);
  // A week that fits from Monday to Sunday is followed by the next Monday: Monday to Friday leaves the weekend out.
  const startWd = (dayDate(plan.startDate).getDay() + 6) % 7;
  if (startWd + lastDay(plan) < 6) after = planDate(plan, 7 - startWd);
  return after.getTime() > today.getTime() ? after : today;
}

/**
 * The profile for a week that starts on `start`: the household's full week, cut at that Sunday when it
 * starts mid-week (so the one after starts on a Monday). `weekDays` keeps the full count.
 */
export function profileForWeek(profile: Profile, start: Date): Profile {
  const full = fullWeekDays(profile);
  const days = Math.min(full, 7 - ((start.getDay() + 6) % 7));
  const { weekDays: _, ...rest } = profile;
  return days < full ? { ...rest, days, weekDays: full } : { ...rest, days };
}

/** `plan` as the newest past week (an older copy of it goes), keeping HISTORY_MAX. */
export function archive(history: Plan[], plan: Plan): Plan[] {
  return [plan, ...history.filter((p) => p.id !== plan.id)].slice(0, HISTORY_MAX);
}

/** The dishes a week cooked, in plan order, once each (leftover lunches are the same dish). */
export function cookedRecipeIds(plan: Pick<Plan, "meals">): string[] {
  return [...new Set(plan.meals.filter((m) => !m.fromLeftovers).map((m) => m.recipeId))];
}

/** The past weeks once the current one is replaced: it joins them, unless nobody ate any of it yet. */
export function historyWhenReplaced({ plan, history }: { plan: Plan | null; history: Plan[] }): Plan[] {
  return plan && !isUpcoming(plan) ? archive(history, plan) : history;
}

/** Recipe ids per past week, newest first: what the planner penalises. */
export function recentRecipeIds(history: Plan[]): string[][] {
  return history.map(cookedRecipeIds);
}

/**
 * How many recipes the household has, when they are too few for two different weeks and this one brings back
 * dishes of the last: what Semana explains. `quick`: it's the time limit that leaves so few. Null when the
 * pool is roomy, or when the dishes that came back were picked by hand.
 */
export function smallPoolRepeats(plan: Plan, history: Plan[], profile: Profile): { recipes: number; quick: boolean } | null {
  // A week redone on its own first day (the onboarding again) replaces one nobody ate.
  const before = history.find((p) => p.startDate < plan.startDate);
  const last = before ? cookedRecipeIds(before) : [];
  const cooked = plan.meals.filter((m) => !m.fromLeftovers);
  if (!cooked.some((m) => !m.picked && last.includes(m.recipeId))) return null;
  const need = last.length + cooked.length;
  const pool = eligibleRecipes(profile, catalog);
  if (pool.length < need) return { recipes: pool.length, quick: false };
  const inTime = quickEnough(pool, profile).length;
  return inTime < need ? { recipes: inTime, quick: true } : null;
}

/**
 * What's left of the previous week while the next one waits to start: its
 * meals from today up to the day before `plan` starts. Dishes the household
 * can no longer eat (an allergy added since) are left out.
 */
export function tailOf(history: Plan[], plan: Plan | null, profile: Profile | null, now = new Date()): Plan | null {
  const prev = history[0];
  if (!prev || !plan || !isUpcoming(plan, now)) return null;
  const from = todayIndex(prev, now);
  const until = todayIndex(prev, planDate(plan, 0));
  const meals = prev.meals.filter((m) => {
    if (m.day < from || m.day >= until) return false;
    const r = recipesById.get(m.recipeId);
    return !!r && (!profile || (r.diets.includes(profile.diet) && !r.allergens.some((a) => profile.avoidAllergens.includes(a))));
  });
  return meals.length ? { ...prev, meals } : null;
}

/**
 * When to nudge "Planeá la que viene": the evening before the plan's last day,
 * or (if that's gone) the morning after it ends (`ended`). Null once both have passed.
 */
export function planNextReminder(plan: Plan, now = new Date()): { date: Date; ended: boolean } | null {
  const last = lastDay(plan);
  const at = (day: number, h: number, min = 0) => {
    const d = planDate(plan, day);
    d.setHours(h, min, 0, 0);
    return d;
  };
  const options = [
    { date: at(last - 1, 20, 30), ended: false },
    { date: at(last + 1, 10), ended: true },
  ];
  return options.find((o) => o.date.getTime() > now.getTime() + 60_000) ?? null;
}
