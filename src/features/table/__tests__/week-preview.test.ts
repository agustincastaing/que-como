// The week on the table is the one the household gets: it must follow the answers, and never hold on to a dish it can't eat.

import { type Draft, draftStart, finalProfile, newDraft, planFor } from "@/features/onboarding/draft";
import { isoDay } from "@/lib/calendar";
import { catalog, recipesById } from "@/lib/catalog";
import { cartTotal, estimateCart, isEligible, planBudget } from "@/lib/planner";
import { fitsProfile, nextPreview, whyNot } from "../week-preview";

const draft = (over: Partial<Draft> = {}): Draft => ({ ...newDraft(), seed: 7, days: 5, weekDays: 5, ...over });
beforeAll(() => jest.useFakeTimers({ now: new Date(2026, 11, 21, 12) }));
afterAll(() => jest.useRealTimers());

const ids = (p: { plan: { meals: { recipeId: string }[] } }) => p.plan.meals.map((m) => m.recipeId);

it("starts as the week the planner would build", () => {
  const d = draft();
  expect(ids(nextPreview(null, d))).toEqual(planFor(finalProfile(d), d.seed, { startDate: draftStart(d) }).meals.map((m) => m.recipeId));
});

it("a restriction keeps the dishes that still fit and swaps the rest, for every seed", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const before = draft({ seed });
    const a = nextPreview(null, before);
    for (const over of [{ avoidAllergens: ["gluten"] }, { diet: "vegetariano" }, { dislikedIngredients: ["cebolla"] }, { dislikedProteins: ["pollo"] }] as Partial<Draft>[]) {
      const after = { ...before, ...over };
      const b = nextPreview(a, after);
      const profile = finalProfile(after);
      expect(b.plan.meals.every((m) => isEligible(recipesById.get(m.recipeId)!, profile))).toBe(true);
      expect(fitsProfile(b.plan, profile, isoDay(draftStart(after)))).toBe(true);
      expect(b.plan.meals.some((m) => m.picked)).toBe(false);
      const fresh = planFor(profile, seed, { startDate: draftStart(after) });
      const replanned = JSON.stringify(ids(b)) === JSON.stringify(fresh.meals.map((m) => m.recipeId));
      a.plan.meals.forEach((m, i) => {
        if (!replanned && isEligible(recipesById.get(m.recipeId)!, profile)) expect(b.plan.meals[i].recipeId).toBe(m.recipeId);
      });
    }
  }
});

it("holding dishes never leaves the week dearer than the planner's own when it's over the budget", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const d = draft({ seed, budgetTouched: true, budgetWeekly: 38000 });
    const after: Draft = { ...d, avoidAllergens: ["gluten", "lacteos"] };
    const b = nextPreview(nextPreview(null, d), after);
    const cost = cartTotal(estimateCart(b.plan, catalog));
    const own = cartTotal(estimateCart(planFor(finalProfile(after), seed, { startDate: draftStart(after) }), catalog));
    expect(cost <= planBudget(finalProfile(after)) || cost <= own).toBe(true);
  }
});

it("other answers plan again; the store and the cards don't touch the dishes", () => {
  const d = draft();
  const a = nextPreview(null, d);
  expect(nextPreview(a, { ...d, days: 3, weekDays: 3 }).plan.meals).toHaveLength(3);
  expect(nextPreview(a, d)).toBe(a);
  const store = nextPreview(a, { ...d, store: "carrefour", wallet: { ...d.wallet, wallets: ["modo"] } });
  expect(store.plan).toBe(a.plan);
  expect(store.profile.store).toBe("carrefour");
});

it("a week is only handed over when it is this profile's", () => {
  const d = draft();
  const { plan, profile } = nextPreview(null, d);
  const start = isoDay(draftStart(d));
  expect(fitsProfile(plan, profile, start)).toBe(true);
  expect(fitsProfile(plan, profile, "2026-12-28")).toBe(false);
  expect(fitsProfile(plan, { ...profile, days: 4 }, start)).toBe(false);
  expect(fitsProfile(plan, { ...profile, meals: ["almuerzo", "cena"] }, start)).toBe(false);
  const banned = recipesById.get(plan.meals[0].recipeId)!.ingredients[0].ingredientId;
  expect(fitsProfile(plan, { ...profile, dislikedIngredients: [banned] }, start)).toBe(false);
});

it("whyNot names the reason exactly when the dish is ruled out", () => {
  const base = finalProfile(draft());
  for (const p of [base, { ...base, avoidAllergens: ["gluten" as const] }, { ...base, diet: "vegano" as const }, { ...base, dislikedProteins: ["pollo" as const] }, { ...base, dislikedIngredients: ["cebolla"] }])
    for (const r of catalog.recipes) expect(whyNot(r, p) === null).toBe(isEligible(r, p));
  const gluten = catalog.recipes.find((r) => r.allergens.includes("gluten"))!;
  expect(whyNot(gluten, { ...base, avoidAllergens: ["gluten"] })).toBe("Tiene TACC");
});
