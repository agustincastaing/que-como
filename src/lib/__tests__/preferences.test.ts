// «Más verdura» and «Menos carne roja»: wishes that move the week without breaking what matters more (the budget,
// the time to cook, not eating last week's dishes again).

import { catalog, ingredientsById, recipesById } from "@/lib/catalog";
import { budgetScale, cheapestPlanCost, dietPhrase, preferencePhrases, vegToSay } from "@/lib/derive";
import { cartTotal, estimateCart, generatePlan, planBudget, replan, swapCandidates } from "@/lib/planner";
import type { Plan, Profile, Recipe } from "@/lib/types";
import { isRedMeat, PLENTY_OF_VEG_G, vegGrams } from "@/lib/veg";

const WEEKS = 4;
const SEEDS = Array.from({ length: 12 }, (_, i) => 1 + i * 7919);
const base: Profile = { adults: 2, kids: 0, budgetWeekly: 0, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
const at = (over: Partial<Profile>, tier: "min" | "ajustado" | "normal"): Profile => {
  const p = { ...base, ...over };
  return { ...p, budgetWeekly: budgetScale(p, cheapestPlanCost(p))[tier] };
};
const monday = (week: number) => new Date(2026, 10, 2 + 7 * week, 12);
const dishes = (plan: Plan): Recipe[] => plan.meals.filter((m) => !m.fromLeftovers).map((m) => recipesById.get(m.recipeId)!);
const veg = (r: Recipe) => vegGrams(r, ingredientsById);
const cost = (plan: Plan) => cartTotal(estimateCart(plan, catalog));
const last = (plan: Plan, recent: string[][]) => dishes(plan).filter((r) => recent[0]?.includes(r.id)).length;
const MEAT = ["vacuna", "cerdo", "pollo", "pescado", "mariscos"];

/** Weeks one after the other, each steering clear of the ones before; what a week has on average. */
function live(p: Profile) {
  const sum = { veg: 0, dishes: 0, cost: 0, red: 0, meat: 0 };
  for (const seed of SEEDS) {
    const recent: string[][] = [];
    for (let w = 0; w < WEEKS; w++) {
      const plan = generatePlan(p, catalog, { seed: seed + w, startDate: monday(w), recent });
      const rs = dishes(plan);
      sum.dishes += rs.length;
      sum.veg += rs.reduce((g, r) => g + veg(r), 0);
      sum.cost += cost(plan);
      sum.red += rs.filter(isRedMeat).length;
      sum.meat += rs.filter((r) => MEAT.includes(r.protein)).length;
      recent.unshift(rs.map((r) => r.id));
    }
  }
  const weeks = SEEDS.length * WEEKS;
  return { veg: sum.veg / sum.dishes, cost: sum.cost / weeks, red: sum.red / weeks, meat: sum.meat / weeks };
}

it("veg is what comes from the verdulería, without starch nor seasoning", () => {
  const of = (...parts: [string, number, "g" | "u"][]) => vegGrams({ ingredients: parts.map(([ingredientId, qty, unit]) => ({ ingredientId, qty, unit })) }, ingredientsById);
  expect(of(["zapallito", 200, "g"], ["cebolla", 50, "g"])).toBe(250);
  expect(of(["papa", 300, "g"], ["batata", 200, "g"], ["ajo", 5, "g"], ["perejil", 5, "g"], ["limon", 30, "g"])).toBe(0);
  // By the piece, or from another aisle.
  expect(of(["palta", 0.5, "u"], ["pure-tomate", 150, "g"], ["no-existe", 100, "g"])).toBe(0);
});

describe("a week in a «de todo» household with a normal budget", () => {
  const p = at({}, "normal");
  const today = live(p);

  it("«Más verdura»: much more veg, about the same cost, and it doesn't stop having meat", () => {
    const more = live({ ...p, moreVeg: true });
    expect(more.veg).toBeGreaterThan(today.veg * 1.4);
    expect(more.cost).toBeLessThan(today.cost * 1.06);
    expect(more.meat).toBeGreaterThan(today.meat * 0.95);
  });

  it("«Menos carne roja» with «Más verdura»: both count", () => {
    const both = live({ ...p, moreVeg: true, lessRedMeat: true });
    expect(both.red).toBeLessThan(today.red);
    expect(both.veg).toBeGreaterThan(today.veg * 1.4);
  });
});

it("«Menos carne roja» is less, not none", () => {
  // Four at the table eat it once or twice a week: down to about one, and with «Más verdura» too it still shows up.
  const family = at({ kids: 2 }, "normal");
  const now = live(family).red;
  const less = live({ ...family, lessRedMeat: true }).red;
  expect(less).toBeLessThan(now * 0.75);
  expect(less).toBeGreaterThan(0.6);
  expect(live({ ...family, lessRedMeat: true, moreVeg: true }).red).toBeGreaterThan(0.3);
  // With more meals there's more to take out: half of it.
  const both = at({ meals: ["almuerzo", "cena"], days: 7 }, "normal");
  expect(live({ ...both, lessRedMeat: true }).red).toBeLessThan(live(both).red * 0.55);
});

it.each([["two", {}], ["a family", { kids: 2 }]] as [string, Partial<Profile>][])("with both on, %s eat less red meat than with neither, and still see it the first week", (_, over) => {
  const p = at(over, "normal");
  const both: Profile = { ...p, moreVeg: true, lessRedMeat: true };
  expect(live(both).red).toBeLessThan(live(p).red * 0.85);
  // The week on screen while they're tapped: nothing eaten before it.
  const first = Array.from({ length: 40 }, (_, i) => dishes(generatePlan(both, catalog, { seed: 1 + i * 7919, startDate: monday(0) })).filter(isRedMeat).length);
  expect(first.filter((n) => n > 0).length / first.length).toBeGreaterThan(0.5);
});

it("fitting the week to a tight budget doesn't undo it", () => {
  const p = at({ kids: 2 }, "ajustado");
  expect(live({ ...p, moreVeg: true }).veg).toBeGreaterThan(live(p).veg * 1.15);
});

describe("next to the week without them: never further over the budget, nor more dishes from last week, nor longer to cook", () => {
  const homes: [string, Profile][] = [
    ["the slider's floor", at({}, "min")],
    ["tight", at({}, "ajustado")],
    ["sin TACC, tight", at({ avoidAllergens: ["gluten"] }, "ajustado")],
    ["quick dishes", at({ time: "rapido" }, "normal")],
    ["14 meals", at({ meals: ["almuerzo", "cena"], days: 7 }, "normal")],
    ["the cheapest", { ...at({}, "min"), cheapest: true }],
  ];
  const late = (plan: Plan, p: Profile) => plan.meals.filter((m) => recipesById.get(m.recipeId)!.timeMinutes > (p.time === "rapido" ? (m.day > 4 ? 50 : 35) : m.day > 4 ? 120 : 60)).length;

  it.each(homes)("%s", (_, p) => {
    for (const seed of SEEDS.slice(0, 8)) {
      const recent = [dishes(generatePlan(p, catalog, { seed: seed + 1, startDate: monday(0) })).map((r) => r.id)];
      const opts = { seed, startDate: monday(1), recent };
      const without = generatePlan(p, catalog, opts);
      for (const wish of [{ moreVeg: true }, { lessRedMeat: true }, { moreVeg: true, lessRedMeat: true }] as const) {
        const plan = generatePlan({ ...p, ...wish }, catalog, opts);
        expect(plan.meals).toHaveLength(without.meals.length);
        expect(cost(plan)).toBeLessThanOrEqual(p.cheapest ? cost(without) : Math.max(planBudget(p), cost(without)));
        expect(last(plan, recent)).toBeLessThanOrEqual(last(without, recent));
        expect(late(plan, p)).toBeLessThanOrEqual(late(without, p));
      }
    }
  });
});

it("the cheapest week, and the slider's floor with it, are the same with or without them", () => {
  for (const p of [base, { ...base, kids: 2, days: 7 }, { ...base, avoidAllergens: ["gluten" as const] }]) {
    const floor = cheapestPlanCost(p);
    // Another household in between, so the answer isn't only the one remembered.
    const wished: Profile = { ...p, moreVeg: true, lessRedMeat: true };
    jest.isolateModules(() => expect((require("@/lib/derive") as typeof import("@/lib/derive")).cheapestPlanCost(wished)).toBe(floor));
    expect(budgetScale(wished, floor)).toEqual(budgetScale(p, floor));
  }
});

it("«Cambiar» brings the dishes with veg up, and leaves last week's for the end", () => {
  const p = at({}, "normal");
  const top = (profile: Profile, recent?: string[][]) =>
    SEEDS.flatMap((seed) => {
      const plan = generatePlan(p, catalog, { seed, startDate: monday(0) });
      return swapCandidates(plan, 2, "cena", profile, catalog, 4, recent);
    });
  const grams = (rs: Recipe[]) => rs.reduce((g, r) => g + veg(r), 0) / rs.length;
  expect(grams(top({ ...p, moreVeg: true }))).toBeGreaterThan(grams(top(p)) * 1.3);
  const recent = [catalog.recipes.filter((r) => veg(r) >= 220).slice(0, 5).map((r) => r.id)];
  expect(top({ ...p, moreVeg: true }, recent).filter((r) => recent[0].includes(r.id))).toEqual([]);
});

it("«Cambiar» on a first week doesn't open with a dish there's no time for", () => {
  let late = 0;
  let asked = 0;
  for (const over of [{ avoidAllergens: ["gluten"] }, { kids: 2 }] as Partial<Profile>[]) {
    const p = { ...at({ ...over, time: "rapido" }, "normal"), moreVeg: true } as Profile;
    for (const seed of SEEDS) {
      const plan = generatePlan(p, catalog, { seed, startDate: monday(0) });
      for (const m of plan.meals) {
        asked++;
        // Monday to Friday: 35 minutes.
        if (swapCandidates(plan, m.day, m.meal, p, catalog, 1)[0].timeMinutes > 35) late++;
      }
    }
  }
  // Few dishes without gluten are quick: one that nearly is still leads now and then.
  expect(late / asked).toBeLessThan(0.1);
});

it("a rebuilt week with a dish picked by hand keeps the budget first", () => {
  const p = at({}, "ajustado");
  for (const seed of SEEDS) {
    const plan = generatePlan(p, catalog, { seed, startDate: monday(0) });
    const picked: Plan = { ...plan, meals: plan.meals.map((m, i) => (i === 1 ? { ...m, recipeId: "bife-con-ensalada", picked: true } : m)) };
    const without = replan(picked, p, catalog, 0);
    const plan2 = replan(picked, { ...p, moreVeg: true, lessRedMeat: true }, catalog, 0);
    expect(plan2.meals[1].recipeId).toBe("bife-con-ensalada");
    expect(cost(plan2)).toBeLessThanOrEqual(Math.max(planBudget(p), cost(without)));
  }
});

it("repeating a week brings its dishes back whatever they asked for", () => {
  const p = at({}, "normal");
  const prefer = ["milanesas-con-pure", "lasagna-de-carne", "pizza-casera", "noquis-con-filetto", "hamburguesas-caseras"];
  const plan = generatePlan({ ...p, moreVeg: true, lessRedMeat: true }, catalog, { seed: 3, startDate: monday(0), prefer });
  expect(dishes(plan).map((r) => r.id).sort()).toEqual([...prefer].sort());
});

describe("what the screens say", () => {
  const rich = catalog.recipes.find((r) => veg(r) >= PLENTY_OF_VEG_G && !isRedMeat(r))!;
  const poor = catalog.recipes.find((r) => veg(r) < PLENTY_OF_VEG_G && isRedMeat(r))!;
  const week = (...rs: Recipe[]) => ({ meals: rs.map((r, day) => ({ day, meal: "cena" as const, recipeId: r.id, portions: 2 })) });

  it("Semana counts only what was asked for", () => {
    expect(preferencePhrases(week(rich, rich, poor), {})).toEqual([]);
    expect(preferencePhrases(week(rich, rich, poor), { moreVeg: true })).toEqual(["2 con bastante verdura"]);
    expect(preferencePhrases(week(rich, rich, poor), { moreVeg: true, lessRedMeat: true })).toEqual(["2 con bastante verdura", "1 con carne roja"]);
    expect(preferencePhrases(week(rich), { lessRedMeat: true })).toEqual(["ningún plato de carne roja"]);
    expect(preferencePhrases(week(poor), { moreVeg: true })).toEqual(["ninguna comida con bastante verdura"]);
  });

  it("a dish says its grams only with «Más verdura» and only when it has plenty", () => {
    expect(vegToSay(rich, { moreVeg: true })).toBe(Math.round(veg(rich) / 10) * 10);
    expect(vegToSay(rich, {})).toBeNull();
    expect(vegToSay(rich, null)).toBeNull();
    expect(vegToSay(poor, { moreVeg: true })).toBeNull();
  });

  it("Vos says them next to the diet", () => {
    expect(dietPhrase({ diet: "omnivoro" })).toBe("De todo");
    expect(dietPhrase({ diet: "omnivoro", moreVeg: true, lessRedMeat: true })).toBe("De todo · más verdura · menos carne roja");
  });
});
