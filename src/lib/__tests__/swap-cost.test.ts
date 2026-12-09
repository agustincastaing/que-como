// «Cambiar»: what a swap changes in the week is the cart after it minus the cart now, priced the way the
// cart prices it. Simulator 2026-11-01: Merluza al horno → Berenjenas a la parmesana said «unos $ 100 más
// en la semana» while the week's total dropped $ 2.386 (merluza sold per 100 g, the parsley bunch gone, a
// basil bunch added, cheese and tomato purée already bought for another dinner). Per gram, it got the sign wrong.

import { swapPriceText } from "@/features/plan/money";
import type { AppState } from "@/lib/app-state";
import type { ResolvedLine } from "@/lib/cart";
import { buildRequest } from "@/lib/cart-client";
import { isoDay } from "@/lib/calendar";
import { catalog, ingredientsById } from "@/lib/catalog";
import { formatArs } from "@/lib/format";
import { generatePlan, replaceMeal, swapCandidates } from "@/lib/planner";
import type { Pantry } from "@/lib/pantry";
import type { StoreProduct } from "@/lib/stores/types";
import { lineCost, overridesAfter, swapCost, swapLines } from "@/lib/swap-cost";
import type { Plan, Profile } from "@/lib/types";

// Bought today: a fixed date expires (fresh fish lasts days) and the pantry stops covering it.
const TODAY = isoDay(new Date());

const profile: Profile = { adults: 2, kids: 1, budgetWeekly: 70_000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["almuerzo", "cena"], days: 7, leftovers: true, store: "coto" };
const START = new Date(2026, 10, 2, 12);

/** A store product for an ingredient: weight-sold ones per 100 g, the rest in a pack of its own size; prices off our estimate. */
function product(id: string, factor: number): StoreProduct {
  const ing = ingredientsById.get(id)!;
  const base = { store: "coto" as const, skuId: `sku-${id}`, productId: id, name: id, image: null };
  if (ing.soldByWeight && ing.pack.unit === "g") return { ...base, price: Math.round((ing.estPriceArs / ing.pack.size) * 100 * factor), weighable: true, cartUnitSize: 0.1 } as StoreProduct;
  const size = Math.max(1, Math.round(ing.pack.size * (0.5 + factor / 2)));
  return { ...base, price: Math.round(ing.estPriceArs * factor), content: { amount: size, unit: ing.pack.unit } } as StoreProduct;
}

/** The store has answered some ingredients (`share` of them, deterministically), at prices 0.7–1.6× our estimate. */
function storeKnowing(share: number): (id: string) => ResolvedLine | undefined {
  const lines = new Map<string, ResolvedLine>();
  [...ingredientsById.keys()].forEach((id, i) => {
    if ((i * 37) % 100 >= share * 100) return;
    lines.set(id, { ingredientId: id, needed: 0, status: "ok", product: product(id, 0.7 + ((i * 13) % 10) / 10) });
  });
  return (id) => lines.get(id);
}

/** The week's cart total, from the request cart-client builds (pantry, hand-set amounts), each line priced like the cart does. */
function cartTotal(plan: Plan, pantry: Pantry, qtyOverride: Record<string, number>, known: (id: string) => ResolvedLine | undefined) {
  const state = { profile, plan, store: "coto", history: [], wallet: null, capUsage: [], tweaks: { pantry, productChoice: {}, qtyOverride } } as unknown as AppState;
  return buildRequest(state)!.lines.reduce((s, l) => s + lineCost(l.ingredientId, l.needed, known).cost, 0);
}

describe("swapCost: the cart after the swap minus the cart now", () => {
  it.each([
    ["our estimate only", 0],
    ["the store priced half", 0.5],
    ["the store priced everything", 1],
  ])("the label's sign is the sign of the total's change, for every slot and candidate (%s)", (_, share) => {
    const known = storeKnowing(share);
    let checked = 0;
    for (const seed of [3, 41, 2026]) {
      const plan = generatePlan(profile, catalog, { seed, startDate: START });
      // Something at home and an amount set by hand, as a real week has.
      const first = plan.meals.find((m) => !m.fromLeftovers)!;
      const firstIng = catalog.recipes.find((r) => r.id === first.recipeId)!.ingredients;
      const pantry: Pantry = { [firstIng[0].ingredientId]: { since: TODAY, qty: firstIng[0].qty } };
      const qtyOverride = { [firstIng[firstIng.length - 1].ingredientId]: 1234 };
      const before = cartTotal(plan, pantry, qtyOverride, known);
      for (const m of plan.meals.filter((x) => !x.fromLeftovers)) {
        for (const r of swapCandidates(plan, m.day, m.meal, profile, catalog, 8)) {
          const next = replaceMeal(plan, m.day, m.meal, r.id);
          const diff = cartTotal(next, pantry, overridesAfter(qtyOverride, plan, next), known) - before;
          const cost = swapCost({ plan, day: m.day, meal: m.meal, pantry, qtyOverride, known }, r.id);
          expect(cost.week).toBe(diff);
          const { text } = swapPriceText(cost);
          if (/más/.test(text)) expect(diff).toBeGreaterThan(0);
          else if (/menos/.test(text)) expect(diff).toBeLessThan(0);
          else expect(Math.abs(diff)).toBeLessThan(cost.estimated ? 50 : 1);
          if (share === 1) expect(cost.estimated).toBe(false);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });

  it("Merluza al horno → Berenjenas a la parmesana with cheese and purée already bought: less, not «$ 100 más»", () => {
    const plan: Plan = {
      ...generatePlan(profile, catalog, { seed: 3, startDate: START }),
      meals: [
        { day: 0, meal: "cena", recipeId: "merluza-al-horno", portions: 2 },
        { day: 1, meal: "cena", recipeId: "polenta-con-salsa", portions: 2 },
      ],
    };
    // The store priced every ingredient at our estimate; merluza and the like by 100 g.
    const known = (id: string): ResolvedLine => ({ ingredientId: id, needed: 0, status: "ok", product: product(id, 1) });
    const cost = swapCost({ plan, day: 0, meal: "cena", known }, "berenjenas-a-la-parmesana");
    const before = cartTotal(plan, {}, {}, known);
    const after = cartTotal(replaceMeal(plan, 0, "cena", "berenjenas-a-la-parmesana"), {}, {}, known);
    expect(after).toBeLessThan(before);
    expect(cost).toEqual({ week: after - before, estimated: false });
    expect(swapPriceText(cost)).toEqual({ text: `${formatArs(before - after)} menos en la semana`, cheaper: true });
  });

  it("an ingredient the pantry covers whole costs nothing either way", () => {
    const plan: Plan = { ...generatePlan(profile, catalog, { seed: 3, startDate: START }), meals: [{ day: 0, meal: "cena", recipeId: "merluza-al-horno", portions: 2 }] };
    const known = () => undefined;
    const withMerluzaAtHome = swapCost({ plan, day: 0, meal: "cena", pantry: { "merluza-filet": { since: TODAY } }, known }, "berenjenas-a-la-parmesana");
    const without = swapCost({ plan, day: 0, meal: "cena", known }, "berenjenas-a-la-parmesana");
    expect(withMerluzaAtHome.week).toBeGreaterThan(without.week);
    expect(withMerluzaAtHome.estimated).toBe(true);
  });

  it("the same dish changes nothing", () => {
    const plan = generatePlan(profile, catalog, { seed: 3, startDate: START });
    const m = plan.meals.find((x) => !x.fromLeftovers)!;
    expect(swapCost({ plan, day: m.day, meal: m.meal, known: () => undefined }, m.recipeId)).toEqual({ week: 0, estimated: false });
  });
});

// Simulator 2026-12-09: a swap announced +$ 2.400 and the total went up $ 3.600. For another amount the store may
// have another product, so only its answer for that amount is exact.
it("with the store's answers for the new amounts the figure is theirs; until then it says it's an estimate", () => {
  const plan = generatePlan(profile, catalog, { seed: 41, startDate: START });
  const known = storeKnowing(1);
  const slot = { plan, day: 0, meal: "cena" as const };
  const dishes = swapCandidates(plan, 0, "cena", profile, catalog, 4).map((r) => r.id);
  const answers = new Map(swapLines(slot, dishes).map((l) => [`${l.ingredientId}|${l.needed}`, { ingredientId: l.ingredientId, needed: l.needed, status: "ok", cost: 1234 } as ResolvedLine]));
  expect(answers.size).toBeGreaterThan(0);
  const priced = (id: string, needed: number) => answers.get(`${id}|${needed}`);
  for (const d of dishes) {
    const [one, ...rest] = swapLines(slot, [d]);
    expect(swapCost({ ...slot, known, priced }, d).estimated).toBe(false);
    expect(swapCost({ ...slot, known, priced: () => undefined }, d).estimated).toBe(true);
    // One more peso in one answer is one more peso in the week.
    const dearer = (id: string, needed: number) => (id === one.ingredientId ? { ...priced(id, needed)!, cost: 1235 } : priced(id, needed));
    expect(swapCost({ ...slot, known, priced: dearer }, d).week - swapCost({ ...slot, known, priced }, d).week).toBe(1 + rest.filter((l) => l.ingredientId === one.ingredientId).length);
  }
});
