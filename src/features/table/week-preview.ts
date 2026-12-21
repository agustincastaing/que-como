// The week the onboarding shows on the table while the questions are being answered: the same planner that
// builds the final one. A restriction only swaps the dishes it rules out; any other answer plans the week again.

import { isoDay, todayIso } from "@/lib/calendar";
import { catalog } from "@/lib/catalog";
import { ALLERGEN_CONTAINS, estimateFor, PROTEIN_LABEL, shortIngredientName } from "@/lib/derive";
import { getState } from "@/lib/app-state";
import { pantryForPlanner } from "@/lib/pantry";
import { cartTotal, isEligible, planBudget, replan } from "@/lib/planner";
import type { Plan, Profile, Recipe } from "@/lib/types";
import { recentRecipeIds } from "@/lib/weeks";
import { type Draft, draftStart, finalProfile, planFor } from "@/features/onboarding/draft";

export interface WeekPreview {
  plan: Plan;
  profile: Profile;
}

/** The answers that only rule dishes out. The budget is one of them when it moved on its own (its default follows the household's cheapest week). */
const RESTRICTIONS = { diet: undefined, avoidAllergens: undefined, dislikedProteins: undefined, dislikedIngredients: undefined } as const;

const rest = (p: Profile, budgetTouched: boolean) => JSON.stringify({ ...p, ...RESTRICTIONS, store: undefined, postalCode: undefined, ...(budgetTouched ? {} : { budgetWeekly: 0 }) });
const restrictions = (p: Profile) => JSON.stringify([p.diet, p.avoidAllergens, p.dislikedProteins, p.dislikedIngredients]);

const overBudget = (plan: Plan, p: Profile) => !p.cheapest && !p.noCap && cartTotal(estimateFor(plan, getState().tweaks.pantry)) > planBudget(p);

/** The week for these answers, starting from the one on the table. The same object when nothing that matters changed. */
export function nextPreview(prev: WeekPreview | null, draft: Draft): WeekPreview {
  const profile = finalProfile(draft);
  const start = draftStart(draft);
  const fresh = (): WeekPreview => ({ plan: planFor(profile, draft.seed, { startDate: start }), profile });
  if (!prev || prev.plan.startDate !== isoDay(start) || prev.plan.seed !== draft.seed || rest(prev.profile, draft.budgetTouched) !== rest(profile, draft.budgetTouched)) return fresh();
  if (restrictions(prev.profile) === restrictions(profile)) return prev.profile.store === profile.store && prev.profile.postalCode === profile.postalCode ? prev : { ...prev, profile };
  const { history, tweaks } = getState();
  // The dishes the household can still eat stay where they are, as if they had been picked by hand.
  const held: Plan = { ...prev.plan, meals: prev.plan.meals.map((m) => ({ ...m, picked: true })) };
  const kept = replan(held, profile, catalog, 0, recentRecipeIds(history), { pantry: pantryForPlanner(tweaks.pantry, start) });
  const plan: Plan = { ...kept, meals: kept.meals.map(({ picked: _, ...m }) => m) };
  // Holding dishes can cost more than the budget allows: then the planner's own week for these answers.
  return overBudget(plan, profile) ? fresh() : { plan, profile };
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
