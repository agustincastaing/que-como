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

const start = (d: Draft) => ({ startDate: draftStart(d) });
const NARROWER: Partial<Draft>[] = [{ avoidAllergens: ["gluten"] }, { diet: "vegetariano" }, { dislikedIngredients: ["cebolla"] }, { dislikedProteins: ["pollo"] }];

it("a restriction only swaps the dishes it rules out", () => {
  let held = 0;
  let steadier = 0;
  let cases = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const before = draft({ seed });
    const a = nextPreview(null, before);
    for (const over of NARROWER) {
      const after = { ...before, ...over };
      const b = nextPreview(a, after);
      const profile = finalProfile(after);
      expect(b.plan.meals.every((m) => isEligible(recipesById.get(m.recipeId)!, profile))).toBe(true);
      expect(fitsProfile(b.plan, profile, isoDay(draftStart(after)))).toBe(true);
      expect(b.plan.meals.some((m) => m.picked)).toBe(false);
      const fresh = planFor(profile, seed, start(after)).meals.map((m) => m.recipeId);
      const fits = a.plan.meals.filter((m) => isEligible(recipesById.get(m.recipeId)!, profile));
      const kept = fits.filter((m) => b.plan.meals.some((x) => x.day === m.day && x.recipeId === m.recipeId)).length;
      const keptByFresh = fits.filter((m) => fresh[m.day] === m.recipeId).length;
      cases++;
      if (kept === fits.length) held++;
      if (kept > keptByFresh) steadier++;
    }
  }
  // All of them stay, but for a week that would have gone over the budget; planning again from scratch wouldn't do that.
  expect(held / cases).toBeGreaterThan(0.95);
  expect(steadier / cases).toBeGreaterThan(0.3);
});

it("taking a restriction off gives the open week back, not the narrow one", () => {
  for (let seed = 1; seed <= 25; seed++)
    for (const over of [{ diet: "vegano" }, { diet: "vegetariano" }, { avoidAllergens: ["gluten"] }] as Partial<Draft>[]) {
      const d = draft({ seed });
      const first = nextPreview(null, d);
      const back = nextPreview(nextPreview(first, { ...d, ...over }), d);
      expect(ids(back)).toEqual(ids(first));
    }
});

it("a restriction tapped by mistake and off again leaves the week as it was, with others already set", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const d = draft({ seed });
    const strict: Draft = { ...d, avoidAllergens: ["gluten"] };
    const before = nextPreview(nextPreview(null, d), strict);
    const back = nextPreview(nextPreview(before, { ...strict, dislikedProteins: ["pollo"] }), strict);
    expect(ids(back)).toEqual(ids(before));
  }
});

it("«Más barato» after moving the slider: a restriction still leaves the rest of the dishes", () => {
  let held = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const d = draft({ seed, budgetTouched: true, budgetWeekly: 70000, cheapest: true });
    const after: Draft = { ...d, avoidAllergens: ["gluten"] };
    const a = nextPreview(null, d);
    const b = nextPreview(a, after);
    const fits = a.plan.meals.filter((m) => isEligible(recipesById.get(m.recipeId)!, finalProfile(after)));
    if (fits.every((m) => b.plan.meals.some((x) => x.day === m.day && x.recipeId === m.recipeId))) held++;
    // And it's still the cheapest it can be, give or take.
    const own = cartTotal(estimateCart(planFor(finalProfile(after), seed, start(after)), catalog));
    expect(cartTotal(estimateCart(b.plan, catalog))).toBeLessThanOrEqual(own * 1.031);
  }
  expect(held).toBeGreaterThan(15);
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

it("«Más verdura» and «Menos carne roja» change the week on the table, and off again it's the one it was", () => {
  const changed = { moreVeg: 0, lessRedMeat: 0 };
  for (let seed = 1; seed <= 10; seed++)
    for (const wish of [{ moreVeg: true }, { lessRedMeat: true }] as Partial<Draft>[]) {
      const d = draft({ seed });
      const a = nextPreview(null, d);
      const b = nextPreview(a, { ...d, ...wish });
      // The same week the planner gives them at the end.
      expect(ids(b)).toEqual(planFor(finalProfile({ ...d, ...wish }), seed, start(d)).meals.map((m) => m.recipeId));
      if (ids(b).join() !== ids(a).join()) changed[wish.moreVeg ? "moreVeg" : "lessRedMeat"]++;
      expect(ids(nextPreview(b, { ...d, moreVeg: undefined, lessRedMeat: undefined }))).toEqual(ids(a));
    }
  expect(changed.moreVeg).toBeGreaterThan(7);
  // A week with one red meat dish, or none, already is one with little.
  expect(changed.lessRedMeat).toBeGreaterThan(0);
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
