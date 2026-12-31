// The week the onboarding shows on the table while the questions are being answered: the same planner that
// builds the final one. A restriction only swaps the dishes it rules out; any other answer plans the week again.

import { isoDay, todayIso } from "@/lib/calendar";
import { catalog } from "@/lib/catalog";
import { ALLERGEN_CONTAINS, estimateFor, PROTEIN_LABEL, shortIngredientName } from "@/lib/derive";
import { getState } from "@/lib/app-state";
import { pantryForPlanner } from "@/lib/pantry";
import { cartTotal, isEligible, planBudget, replan } from "@/lib/planner";
import type { Plan, Profile, Recipe } from "@/lib/types";
import { historyWhenReplaced, recentRecipeIds } from "@/lib/weeks";
import { type Draft, draftStart, finalProfile, planFor } from "@/features/onboarding/draft";

export interface WeekPreview {
  plan: Plan;
  profile: Profile;
  /** The answers, other than the restrictions, it was planned for. */
  key: string;
  /** The weeks these answers already had, by their restrictions: tapping one by mistake and off again brings the same dishes back. */
  seen: Readonly<Record<string, Plan>>;
}

/** The answers that only rule dishes out: the rest of them plan the week again. The budget counts as what was asked for, not as the amount it resolves to, which follows the household's cheapest week. */
function rest(p: Profile, asked: string) {
  return JSON.stringify([p.adults, p.kids, p.time, p.meals, p.days, p.weekDays, p.leftovers, p.moreVeg, p.lessRedMeat, asked]);
}
const askedBudget = (d: Draft) => (d.cheapest ? "cheapest" : d.noCap ? "no cap" : d.budgetTouched ? String(d.budgetWeekly) : "ours");
const restrictions = (p: Profile) => JSON.stringify([p.diet, p.avoidAllergens, p.dislikedProteins, p.dislikedIngredients]);
const cost = (plan: Plan) => cartTotal(estimateFor(plan, getState().tweaks.pantry));

/** In «Más barato» a week with held dishes may cost this much more than the planner's own before it isn't the cheapest any more. */
const CHEAPEST_SLACK = 1.03;

/** The week for these answers, starting from the one on the table. The same object when nothing that matters changed. */
export function nextPreview(prev: WeekPreview | null, draft: Draft): WeekPreview {
  const profile = finalProfile(draft);
  const start = draftStart(draft);
  const key = rest(profile, askedBudget(draft));
  // As the past weeks will be once this one replaces the current week.
  const history = historyWhenReplaced(getState());
  const which = restrictions(profile);
  const week = (plan: Plan, seen: WeekPreview["seen"] = {}): WeekPreview => ({ plan, profile, key, seen: { ...seen, [which]: plan } });
  const own = () => planFor(profile, draft.seed, { startDate: start, history });
  if (!prev || prev.plan.startDate !== isoDay(start) || prev.plan.seed !== draft.seed || prev.key !== key) return week(own());
  if (restrictions(prev.profile) === which) return JSON.stringify(prev.profile) === JSON.stringify(profile) ? prev : { ...prev, profile };
  // Something they couldn't eat is back (a restriction taken off, another diet): holding on would leave the week as narrow as it was.
  if (catalog.recipes.some((r) => isEligible(r, profile) && !isEligible(r, prev.profile))) return week(prev.seen[which] ?? own(), prev.seen);
  // The dishes the household can still eat stay where they are, as if they had been picked by hand.
  const held: Plan = { ...prev.plan, meals: prev.plan.meals.map((m) => ({ ...m, picked: true })) };
  const kept = replan(held, profile, catalog, 0, recentRecipeIds(history), { pantry: pantryForPlanner(getState().tweaks.pantry, start) });
  const plan: Plan = { ...kept, meals: kept.meals.map(({ picked: _, ...m }) => m) };
  // Holding dishes can cost more than was asked for: then the planner's own week for these answers.
  if (profile.cheapest) {
    const cheapest = own();
    return week(cost(plan) > cost(cheapest) * CHEAPEST_SLACK ? cheapest : plan, prev.seen);
  }
  return week(!profile.noCap && cost(plan) > planBudget(profile) ? own() : plan, prev.seen);
}

/** True when `plan` can be the week of this profile as it is: its days, its meals, and nothing the household can't eat. */
export function fitsProfile(plan: Plan, profile: Profile, startDate: string = todayIso()): boolean {
  if (plan.startDate !== startDate || !plan.meals.length) return false;
  const slots = new Set(plan.meals.map((m) => `${m.day}-${m.meal}`));
  if (slots.size !== plan.meals.length || slots.size !== profile.days * profile.meals.length) return false;
  const byId = new Map(catalog.recipes.map((r) => [r.id, r]));
  return plan.meals.every((m) => {
    const r = byId.get(m.recipeId);
    return m.day < profile.days && profile.meals.includes(m.meal) && !!r && isEligible(r, profile);
  });
}

const MEATS = new Set(["vacuna", "pollo", "cerdo", "pescado", "mariscos"]);

/** Why this household can't have the dish, said on its plate ("Tiene TACC", "Lleva morrón rojo"); null when it can. */
export function whyNot(recipe: Recipe, p: Profile): string | null {
  const allergen = recipe.allergens.find((a) => p.avoidAllergens.includes(a));
  if (allergen) return ALLERGEN_CONTAINS[allergen];
  if (!recipe.diets.includes(p.diet)) return MEATS.has(recipe.protein) ? `Lleva ${PROTEIN_LABEL[recipe.protein].toLowerCase()}` : `No es ${DIET_WORD[p.diet]}`;
  if (p.dislikedProteins.includes(recipe.protein)) return `Lleva ${PROTEIN_LABEL[recipe.protein].toLowerCase()}`;
  const ing = recipe.ingredients.find((i) => p.dislikedIngredients.includes(i.ingredientId));
  return ing ? `Lleva ${shortIngredientName(ing.ingredientId).toLowerCase()}` : null;
}

const DIET_WORD: Record<Profile["diet"], string> = { omnivoro: "para tu casa", vegetariano: "vegetariano", vegano: "vegano", pescetariano: "pescetariano" };
