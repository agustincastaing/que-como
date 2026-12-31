// Property builders for the events that need more than a line of it, so each
// call site stays a one-liner.

import { getState, markShopped } from "../app-state";
import { estimateFor } from "../derive";
import { planBudget } from "../planner";
import type { Plan, Profile } from "../types";
import { cookedRecipeIds } from "../weeks";
import { analyticsFacts, noteCartSent } from "./client";
import type { EventProps } from "./events";
import { track } from "./index";

/** The weekly budget the plan is held to, or null with «lo más barato». */
export function budgetFor(profile: Profile | null): number | null {
  return profile && !profile.cheapest ? planBudget(profile) : null;
}

export function overBudget(total: number | null, budget: number | null): boolean | null {
  return total === null || budget === null ? null : total > budget;
}

/**
 * A week and the dishes it proposes, to read the swaps against. Without the dishes when the household avoids an
 * allergen: a whole week without gluten says there's a celiac at the table, and that never leaves the phone.
 */
export function proposedWeek(plan: Pick<Plan, "id" | "meals">, profile: Profile): { plan_id: string; recipes?: string[] } {
  return { plan_id: plan.id, ...(profile.avoidAllergens.length ? {} : { recipes: cookedRecipeIds(plan) }) };
}

/** «Plan Generated» for a week just committed. Call before the plan is saved (is_first_plan reads the state). */
export function planGeneratedProps(plan: Plan, profile: Profile, withPrices: boolean, startedAt: number): EventProps["Plan Generated"] {
  const st = getState();
  const estimated = Math.round(estimateFor(plan, st.tweaks.pantry).reduce((sum, l) => sum + l.estCost, 0));
  const budget = budgetFor(profile);
  return {
    is_first_plan: !st.plan && st.history.length === 0,
    with_prices: withPrices,
    duration_ms: Date.now() - startedAt,
    meals_count: plan.meals.length,
    days: profile.days,
    estimated_total: estimated,
    budget_weekly: budget,
    over_budget: overBudget(estimated, budget),
    ...proposedWeek(plan, profile),
  };
}

/**
 * The cart reached the store: `markShopped` (the week's leftovers count next week) plus «Cart Sent To
 * Store», with `first_for_plan` true only the first cart for this week (a second visit, a resumed Coto
 * load, are not another household shopping). Kept apart from markShopped's `shoppedFor`, which copying
 * or sharing the list also sets. Returns what markShopped returns.
 */
export function markSentToStore(props: Omit<EventProps["Cart Sent To Store"], "first_for_plan">, mark?: Parameters<typeof markShopped>[0]): boolean {
  // The week this cart was for: a load that ends after a new week was planned belongs to the old one.
  const planId = mark?.planId ?? getState().plan?.id;
  const first = !!planId && analyticsFacts()?.lastCartPlanId !== planId;
  const marked = markShopped(mark);
  track("Cart Sent To Store", { ...props, first_for_plan: first });
  noteCartSent(planId);
  return marked;
}
