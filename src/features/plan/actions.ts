// Plan actions shared by the week, the swap sheet and the recipe screen.

import { landHaptic, tapHaptic } from "@/components/ui/haptics";
import { analyticsFacts, countWeekPlanned, track } from "@/lib/analytics";
import { proposedWeek } from "@/lib/analytics/props";
import { type AppState, type CartTweaks, getState, setState, tweaksForNewWeek } from "@/lib/app-state";
import { boughtByCart } from "@/lib/cart-client";
import { catalog, recipesById } from "@/lib/catalog";
import { planDate, slotKey, startOfToday, todayIndex, weekdayName } from "@/lib/derive";
import { pantryForPlanner } from "@/lib/pantry";
import { fullWeekDays, replan, replaceMeal } from "@/lib/planner";
import { wantReview } from "@/lib/store-review";
import { overridesAfter } from "@/lib/swap-cost";
import type { MealType, Plan, Profile, Recipe } from "@/lib/types";
import { clearHistory, markFresh, pushHistory, serveWeek, showToast } from "@/lib/ui-store";
import { archive, cookedRecipeIds, isUpcoming, nextWeekStart, profileForWeek, recentRecipeIds } from "@/lib/weeks";
import { planFor, type PlanForOptions } from "@/features/onboarding/draft";

export { overridesAfter };

/** The page sheet's slide-down takes ~350 ms on iOS: what the sheet triggers waits for it, so the change is seen. */
const SHEET_CLOSE_MS = 380;

/** Run `fn` once the sheet that called it is gone (a swap's set-down would otherwise play behind it). */
export function afterSheet(fn: () => void) {
  setTimeout(fn, SHEET_CLOSE_MS);
}

export function difficultyLabel(r: Recipe) {
  return r.difficulty === "facil" ? "Fácil" : "Media";
}

export interface SwapMeta {
  /** Where the swap was asked from. */
  source: "row" | "menu" | "recipe";
  /** What the week's cart changes by, when every price is the store's (not our estimate). */
  priceDelta?: number;
}

/** Apply a swap with the rim, the history entry and an undo toast. */
export function applySwap(plan: Plan, day: number, meal: MealType, recipeId: string, meta: SwapMeta = { source: "row" }) {
  const before = plan;
  const old = plan.meals.find((m) => m.day === day && m.meal === meal);
  const oldId = old?.recipeId;
  track("Meal Swapped", { plan_id: plan.id, from_recipe: oldId ?? "", to_recipe: recipeId, from_picked: !!old?.picked, day, meal, source: meta.source, price_delta: meta.priceDelta });
  const next = replaceMeal(plan, day, meal, recipeId, true);
  const tweaksBefore = getState().tweaks;
  const qtyOverride = overridesAfter(tweaksBefore.qtyOverride, before, next);
  const tweaks = Object.keys(qtyOverride).length === Object.keys(tweaksBefore.qtyOverride).length ? tweaksBefore : { ...tweaksBefore, qtyOverride };
  setState({ plan: next, tweaks });
  // The new dish sets down in its row this frame (meals.tsx SET_DOWN): one thud with it.
  landHaptic();
  const key = slotKey({ day, meal });
  markFresh(key);
  if (oldId) pushHistory(key, oldId);
  const name = recipesById.get(recipeId)?.name ?? "otra receta";
  showToast(`Cambiaste a ${name}`, {
    label: "Deshacer",
    onClick: () => {
      tapHaptic();
      const st = getState();
      if (st.plan?.id !== before.id) return;
      track("Swap Undone");
      // The amounts set by hand come back too, unless the cart was touched since.
      setState(st.tweaks === tweaks ? { plan: before, tweaks: tweaksBefore } : { plan: before });
    },
  });
}

const newSeed = () => Math.floor(Math.random() * 2 ** 31);

/** Undo for a rebuilt week: the old plan back, and the old tweaks unless the cart was touched since. */
function undoTo(plan: Plan, patch: Partial<AppState>, tweaksBefore: CartTweaks, tweaksAfter: CartTweaks) {
  return () => {
    const st = getState();
    if (st.plan?.id !== plan.id) return;
    setState(st.tweaks === tweaksAfter ? { ...patch, tweaks: tweaksBefore } : patch);
  };
}

/** The dishes "Rearmar toda la semana" changes: from today on (the days already eaten stay). */
export function mealsToRebuild(plan: Plan, now = new Date()) {
  const today = todayIndex(plan, now);
  return plan.meals.filter((m) => !m.fromLeftovers && m.day >= today).length;
}

/**
 * "Rearmar toda la semana": new dishes for the rest of the same week, with undo.
 * The days already eaten keep their dishes (history and variety still count them)
 * and the week ends on the same day. Amounts set by hand were for the old dishes;
 * what's at home is still at home.
 */
export function regenerateWeek(profile: Profile, before: Plan) {
  const st = getState();
  const tweaksBefore = st.tweaks;
  const tweaks = { ...tweaksBefore, qtyOverride: {} };
  const today = todayIndex(before);
  // The dishes being replaced count as the most recent week: "otras" means they don't come straight back.
  const replaced = before.meals.filter((m) => !m.fromLeftovers && m.day >= today).map((m) => m.recipeId);
  // Together with last week's (the planner weighs the newest list the most): neither comes back in their place.
  const recent = recentRecipeIds(st.history);
  const plan = replan(before, profile, catalog, today, [[...replaced, ...(recent[0] ?? [])], ...recent.slice(1)], {
    seed: newSeed(),
    keepPicked: false,
    pantry: pantryForPlanner(tweaksBefore.pantry, planDate(before, 0)),
  });
  serveWeek(plan.id);
  setState({ plan, tweaks });
  track("Week Rebuilt", proposedWeek({ id: plan.id, meals: plan.meals.filter((m) => m.day >= today) }, profile));
  clearHistory();
  showToast("Rearmamos tu semana.", { label: "Deshacer", onClick: undoTo(plan, { plan: before }, tweaksBefore, tweaks) });
}

/** "el lunes 3" */
function startPhrase(d: Date) {
  return `el ${weekdayName(d).toLowerCase()} ${d.getDate()}`;
}

/**
 * Start the next week: the current one goes to the history and the new one
 * starts the day after it ends (today if it already ended). A week planned
 * ahead that hasn't started is replaced in place instead: nobody ate it.
 * Week-scoped cart tweaks reset and the pantry rolls over, with what the
 * week's packs leave over (`tweaksForNewWeek`). One undo restores all of it.
 */
function startNextWeek(profile: Profile, mode: "new" | "repeat", build: (opts: PlanForOptions, profile: Profile) => Plan, did: string, later?: Date) {
  const before = getState();
  const current = before.plan;
  const replacing = !!current && isUpcoming(current);
  // A later start ("¿Cuándo arrancamos?") only when the previous week is over: never before the natural start.
  const natural = nextWeekStart(current);
  const ended = natural.getTime() <= startOfToday().getTime();
  const startDate = later && ended && later.getTime() > natural.getTime() ? later : natural;
  const history = current && !replacing ? archive(before.history, current) : before.history;
  // The pantry rolls over first (leftover packs in), so the new week can lean on it.
  const tweaks = replacing ? before.tweaks : tweaksForNewWeek(before.tweaks, { start: startDate, finished: current, bought: boughtByCart(before) });
  // The household's full week again (a first week that started mid-week was shorter), cut at Sunday.
  const weekProfile = profileForWeek(profile, startDate);
  const plan = build({ startDate, history, pantry: tweaks.pantry }, weekProfile);
  serveWeek(plan.id);
  setState({ plan, history, tweaks, profile: weekProfile });
  // A week planned ahead and planned again is still one week.
  track("Next Week Planned", { mode, weeks_planned: replacing ? (analyticsFacts()?.weeksPlanned ?? 0) : countWeekPlanned(), ...proposedWeek(plan, weekProfile) });
  // Only after a week that was lived: one planned today and followed by the next says nothing yet.
  if (current && !replacing && planDate(current, 0).getTime() < startOfToday().getTime()) wantReview(plan.id);
  clearHistory();
  // Cut at Sunday (it started mid-week): say it, so a shorter week isn't a surprise.
  const cut = weekProfile.days < fullWeekDays(weekProfile);
  showToast(`${did}${cut ? `, ${untilSunday(startDate)}` : `: ${startsPhrase(startDate)}`}.`, { label: "Deshacer", onClick: undoTo(plan, { plan: before.plan, history: before.history, profile: before.profile }, before.tweaks, tweaks) });
}

/** "arranca hoy" / "arranca el lunes 3" */
export function startsPhrase(start: Date) {
  return start.getTime() <= startOfToday().getTime() ? "arranca hoy" : `arranca ${startPhrase(start)}`;
}

/** A week cut at Sunday: "de hoy al domingo" / "del jueves 5 al domingo" / "solo para el domingo 8". Short: it has to fit in a toast. */
function untilSunday(start: Date) {
  const today = start.getTime() <= startOfToday().getTime();
  if (start.getDay() === 0) return `solo para ${today ? "hoy" : startPhrase(start)}`;
  return `${today ? "de hoy" : `d${startPhrase(start)}`} al domingo`;
}

/** "Planear la que viene": new dishes, steering clear of the last weeks'. `later`: start after the natural day ("¿Cuándo arrancamos?"). */
export function planNextWeek(profile: Profile, later?: Date) {
  startNextWeek(profile, "new", (opts, p) => planFor(p, newSeed(), opts), "Armamos la semana nueva", later);
}

/** "Repetir esta semana": the same dishes as `week`, placed again from the next start date. */
export function repeatWeek(profile: Profile, week: Plan) {
  const prefer = cookedRecipeIds(week);
  startNextWeek(profile, "repeat", ({ startDate, pantry }, p) => planFor(p, newSeed(), { startDate, history: [], prefer, pantry }), "Repetimos esos platos");
}

/** Recipe route for a planned slot (the recipe screen reads `dia` and `comida`). */
export function recipeHref(recipeId: string, day: number, meal: MealType) {
  return `/receta/${recipeId}?dia=${day}&comida=${meal}`;
}
