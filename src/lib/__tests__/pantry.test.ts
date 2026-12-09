// The pantry (Despensa): what's at home comes off the cart, amounts and dates
// survive edits, things go off, and each finished week's leftover packs carry over.

import { catalog, ingredientsById } from "@/lib/catalog";
import { estimateFor, pantrySplit } from "@/lib/derive";
import {
  carryOver,
  coversNeed,
  daysLeft,
  expiresOn,
  expiryPhrase,
  isExpired,
  lessPantry,
  type Pantry,
  pantryForPlanner,
  pantryFromIds,
  pantryStep,
  splitByPantry,
  withHave,
  withQty,
} from "@/lib/pantry";
import { estimateCart, generatePlan, packFor } from "@/lib/planner";
import type { CartLineEstimate, Plan, Profile } from "@/lib/types";

const profile: Profile = {
  adults: 2,
  kids: 0,
  budgetWeekly: 1_000_000,
  diet: "omnivoro",
  avoidAllergens: [],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "sin-apuro",
  meals: ["cena"],
  days: 5,
  leftovers: false,
  store: "coto",
};
const MONDAY = new Date(2026, 10, 2, 12);
const SATURDAY = new Date(2026, 10, 7, 12);

/** A one-dish week: `portions` of `recipeId` on Monday. */
function week(recipeId: string, portions = 2): Plan {
  return { id: "w", createdAt: "2026-11-02T12:00:00.000Z", startDate: "2026-11-02", seed: 1, meals: [{ day: 0, meal: "cena", recipeId, portions }] };
}

/** A recipe that uses `ingredientId`, and that line of its cart. */
function using(ingredientId: string): { plan: Plan; line: CartLineEstimate } {
  const recipe = catalog.recipes.find((r) => r.ingredients.some((i) => i.ingredientId === ingredientId))!;
  const plan = week(recipe.id);
  return { plan, line: estimateCart(plan, catalog).find((l) => l.ingredientId === ingredientId)! };
}

describe("cart against the pantry", () => {
  // What's gone off depends on the day: pin it to the plan's eve.
  beforeAll(() => jest.useFakeTimers({ now: new Date(2026, 10, 1, 18), doNotFake: ["nextTick", "setImmediate"] }));
  afterAll(() => jest.useRealTimers());
  const plan = generatePlan(profile, catalog, { seed: 11, startDate: MONDAY });
  const lines = estimateCart(plan, catalog);
  const byWeight = lines.find((l) => ingredientsById.get(l.ingredientId)!.soldByWeight && l.needed > 300)!;
  const packed = lines.find((l) => !ingredientsById.get(l.ingredientId)!.soldByWeight && ingredientsById.get(l.ingredientId)!.pack.unit !== "u")!;

  it("an entry without an amount covers the whole line (the old 'ya lo tengo')", () => {
    const { toBuy, covered } = pantrySplit(plan, { [packed.ingredientId]: { since: "2026-11-02" } });
    expect(toBuy.map((l) => l.ingredientId)).not.toContain(packed.ingredientId);
    expect(covered).toEqual([packed]);
    expect(estimateFor(plan, { [packed.ingredientId]: { since: "2026-11-02" } })).toEqual(toBuy);
  });

  it("an amount comes off the need and the rest is rounded to packs again", () => {
    const ing = ingredientsById.get(byWeight.ingredientId)!;
    const rest = lessPantry(byWeight, { qty: 250, since: "2026-11-02" })!;
    expect(rest).toEqual({ ...byWeight, needed: byWeight.needed - 250, ...packFor(byWeight.needed - 250, ing), fromPantry: 250 });
    expect(rest.weightToBuy! % 100).toBe(0);
    expect(rest.estCost).toBeLessThan(byWeight.estCost);
  });

  it("a line disappears only when the pantry covers it (give or take 5 % of a pack)", () => {
    const ing = ingredientsById.get(packed.ingredientId)!;
    expect(lessPantry(packed, { qty: packed.needed, since: "2026-11-02" })).toBeNull();
    expect(lessPantry(packed, { qty: packed.needed - ing.pack.size * 0.04, since: "2026-11-02" })).toBeNull();
    expect(lessPantry(packed, { qty: packed.needed - ing.pack.size * 0.2, since: "2026-11-02" })).not.toBeNull();
    expect(coversNeed(packed.ingredientId, packed.needed, packed.needed - ing.pack.size * 0.04)).toBe(true);
    expect(coversNeed(packed.ingredientId, packed.needed, 0)).toBe(false);
  });

  it("an entry gone off covers nothing: the line is bought again", () => {
    const { plan: tomatoWeek } = using("tomate");
    // Tomate keeps 6 days: ticked on 1 Sept, it's long gone by this week.
    expect(estimateFor(tomatoWeek, { tomate: { since: "2026-09-01" } }).map((l) => l.ingredientId)).toContain("tomate");
    expect(pantrySplit(tomatoWeek, { tomate: { since: "2026-11-01" } }).covered.map((l) => l.ingredientId)).toContain("tomate");
    // A plan that starts later is checked against its first day.
    const later = { ...tomatoWeek, startDate: "2026-11-09" };
    expect(estimateFor(later, { tomate: { since: "2026-11-01" } }).map((l) => l.ingredientId)).toContain("tomate");
  });

  it("buying less of a pack-sold item can still mean the same pack", () => {
    // 1 kg of arroz, 300 g needed, 100 g at home: still one 1 kg pack to buy.
    const { line } = using("arroz");
    const rest = lessPantry(line, { qty: 100, since: "2026-11-02" })!;
    expect(rest.packs).toBe(Math.max(1, Math.ceil((line.needed - 100) / 1000 - 0.05)));
    expect(rest.fromPantry).toBe(100);
  });
});

describe("editing the pantry", () => {
  const now = new Date(2026, 10, 4, 10);

  it("'ya lo tengo' adds an entry without an amount from today, keeping an earlier date; unticking takes it out", () => {
    expect(withHave({}, "arroz", true, now)).toEqual({ arroz: { since: "2026-11-04" } });
    expect(withHave({ arroz: { qty: 200, since: "2026-10-01" } }, "arroz", true, now)).toEqual({ arroz: { since: "2026-10-01" } });
    expect(withHave({ arroz: { since: "2026-10-01" }, leche: { since: "2026-11-01" } }, "arroz", false, now)).toEqual({ leche: { since: "2026-11-01" } });
  });

  // Simulator 2026-12-09: «Ya tengo brócoli», bought on Wednesday, did nothing for the week that starts on Monday.
  it("a tick always counts for the list it's on, also when the food would be gone off by then", () => {
    const line = [estimateCart({ meals: [{ day: 0, meal: "cena", recipeId: "wok-de-pollo", portions: 2 }] } as never, catalog).find((l) => l.ingredientId === "brocoli")!];
    const monday = "2026-11-09";
    const ticked = withHave({}, "brocoli", true, now, monday);
    expect(splitByPantry(line, ticked, monday).covered).toEqual(line);
    // And so does an amount («Ya tenés en casa» +).
    expect(splitByPantry(line, withQty({}, "brocoli", 100, now, monday), monday).toBuy[0].fromPantry).toBe(100);
    // Last week's, long gone off: ticked again, it's one bought since.
    expect(splitByPantry(line, withHave({ brocoli: { since: "2026-10-01" } }, "brocoli", true, now), now).covered).toEqual(line);
  });

  it("an amount keeps the date it came home; zero or none takes it out", () => {
    expect(withQty({}, "arroz", 250, now)).toEqual({ arroz: { qty: 250, since: "2026-11-04" } });
    expect(withQty({ arroz: { qty: 250, since: "2026-10-01" } }, "arroz", 499.6, now)).toEqual({ arroz: { qty: 500, since: "2026-10-01" } });
    expect(withQty({ arroz: { qty: 250, since: "2026-10-01" } }, "arroz", 0, now)).toEqual({});
    expect(withQty({ arroz: { qty: 250, since: "2026-10-01" } }, "arroz", null, now)).toEqual({});
  });

  it("the onboarding chips keep what's still ticked as it was", () => {
    const pantry: Pantry = { arroz: { qty: 700, since: "2026-10-01" }, fideos: { since: "2026-10-01" }, "pechuga-pollo": { qty: 300, since: "2026-11-01" } };
    expect(pantryFromIds(pantry, ["arroz", "pechuga-pollo", "cebolla"], now)).toEqual({
      arroz: { qty: 700, since: "2026-10-01" },
      "pechuga-pollo": { qty: 300, since: "2026-11-01" },
      cebolla: { since: "2026-11-04" },
    });
  });

  it("steps are about a quarter pack, in friendly amounts", () => {
    expect(pantryStep("arroz")).toBe(250); // 1 kg
    expect(pantryStep("fideos-spaghetti")).toBe(100); // 500 g
    expect(pantryStep("queso-rallado")).toBe(25); // 120 g
    expect(pantryStep("papa")).toBe(100); // by weight
    expect(pantryStep("huevos")).toBe(1);
    expect(pantryStep("palta")).toBe(0.5);
  });
});

describe("expiry", () => {
  it("is the date it came home plus the shelf life; meat and fish count as frozen (7 days at least)", () => {
    expect(expiresOn("lechuga", { since: "2026-11-02" })).toBe("2026-11-06"); // 4 days
    expect(expiresOn("pechuga-pollo", { since: "2026-11-02" })).toBe("2026-11-09"); // 2 → 7
    expect(expiresOn("arroz", { since: "2026-11-02" })).toBe("2027-11-02");
  });

  it("counts days from today", () => {
    const item = { since: "2026-11-02" };
    expect(daysLeft("lechuga", item, new Date(2026, 10, 2, 9))).toBe(4);
    expect(daysLeft("lechuga", item, new Date(2026, 10, 5, 23))).toBe(1);
    expect(isExpired("lechuga", item, new Date(2026, 10, 5, 23))).toBe(false);
    expect(isExpired("lechuga", item, "2026-11-06")).toBe(true);
  });

  it("says it plainly", () => {
    const item = { since: "2026-11-02" };
    expect(expiryPhrase("lechuga", item, new Date(2026, 10, 2, 9))).toBe("Vence en 3 días");
    expect(expiryPhrase("lechuga", item, new Date(2026, 10, 4, 9))).toBe("Vence mañana");
    expect(expiryPhrase("lechuga", item, new Date(2026, 10, 5, 9))).toBe("Vence hoy");
    expect(expiryPhrase("lechuga", item, new Date(2026, 10, 6, 9))).toBe("Ya venció");
    expect(expiryPhrase("arroz", item, new Date(2026, 10, 6, 9))).toBe("Dura meses");
  });
});

describe("carryOver (a new week)", () => {
  const { plan: arrozWeek, line: arroz } = using("arroz");

  it("adds what the packs left over: bought − needed, dated the week's start", () => {
    const next = carryOver({}, arrozWeek, { start: SATURDAY, shopped: true });
    expect(next.arroz).toEqual({ qty: Math.round(arroz.packs * 1000 - arroz.needed), since: "2026-11-02" });
  });

  it("uses what the store cart actually bought when it's known", () => {
    const next = carryOver({}, arrozWeek, { start: SATURDAY, shopped: true, bought: new Map([["arroz", arroz.needed + 500]]) });
    expect(next.arroz).toEqual({ qty: 500, since: "2026-11-02" });
  });

  it("an amount asked for by hand is what the estimate buys", () => {
    const next = carryOver({}, arrozWeek, { start: SATURDAY, shopped: true, asked: { arroz: 2600 } });
    expect(next.arroz?.qty).toBe(Math.round(3000 - arroz.needed));
  });

  it("draws the week's need from what was at home first", () => {
    // Plenty at home: nothing bought, the rest stays with its own date.
    expect(carryOver({ arroz: { qty: 900, since: "2026-10-01" } }, arrozWeek, { start: SATURDAY, shopped: true }).arroz).toEqual({ qty: Math.round(900 - arroz.needed), since: "2026-10-01" });
    // A little at home: used up, then the bought pack's leftover comes in.
    const little = 50;
    const bought = packFor(arroz.needed - little, ingredientsById.get("arroz")!).packs * 1000;
    expect(carryOver({ arroz: { qty: little, since: "2026-10-01" } }, arrozWeek, { start: SATURDAY, shopped: true }).arroz).toEqual({
      qty: Math.round(bought - (arroz.needed - little)),
      since: "2026-11-02",
    });
  });

  it("keeps entries without an amount and the ones the week didn't touch, while they keep", () => {
    const pantry: Pantry = { arroz: { since: "2026-01-01" }, "fideos-spaghetti": { qty: 300, since: "2026-10-01" }, lechuga: { since: "2026-11-01" } };
    const next = carryOver(pantry, arrozWeek, { start: SATURDAY, shopped: true });
    expect(next.arroz).toEqual({ since: "2026-01-01" }); // nothing bought, so no leftover either
    expect(next).toMatchObject({ "fideos-spaghetti": { qty: 300, since: "2026-10-01" } });
    expect(next).not.toHaveProperty("lechuga");
  });

  it("skips leftovers that won't keep until the new week, and crumbs from the 100 g rounding", () => {
    // Espinaca keeps 4 days: Monday's bag is gone by Saturday, not by Tuesday.
    const { plan: spinach, line: bag } = using("espinaca");
    expect(bag.packs * 300 - bag.needed).toBeGreaterThan(30);
    expect(carryOver({}, spinach, { start: SATURDAY, shopped: true })).not.toHaveProperty("espinaca");
    expect(carryOver({}, spinach, { start: new Date(2026, 10, 3, 12), shopped: true })).toHaveProperty("espinaca");
    const { plan: meat, line } = using("carne-picada");
    expect(line.weightToBuy! - line.needed).toBeLessThan(100);
    expect(carryOver({}, meat, { start: new Date(2026, 10, 3, 12), shopped: true })).not.toHaveProperty("carne-picada");
  });

  it("credits no leftovers for what never reached the store's cart («Faltaron cosas», not found, Coto couldn't add it)", () => {
    expect(carryOver({}, arrozWeek, { start: SATURDAY, shopped: true, notBought: ["arroz"] })).not.toHaveProperty("arroz");
    expect(carryOver({}, arrozWeek, { start: SATURDAY, shopped: true, notBought: ["lechuga"] })).toHaveProperty("arroz");
  });

  it("credits no leftovers when nothing says the list went to the store", () => {
    // The estimate's packs are a guess: without a handoff, next week buys them again.
    expect(carryOver({}, arrozWeek, { start: SATURDAY })).not.toHaveProperty("arroz");
    expect(carryOver({}, arrozWeek, { start: SATURDAY, bought: new Map([["arroz", arroz.needed + 500]]) })).not.toHaveProperty("arroz");
  });

  it("uses up a perishable ticked without an amount once the week cooked with it; staples stay", () => {
    const { plan: tomatoWeek } = using("tomate");
    const next = carryOver({ tomate: { since: "2026-11-01" }, arroz: { since: "2026-11-01" } }, tomatoWeek, { start: SATURDAY });
    expect(next).not.toHaveProperty("tomate");
    expect(next.arroz).toEqual({ since: "2026-11-01" });
  });
});


describe("pantryForPlanner", () => {
  it("days left from the plan's start; gone-off entries out", () => {
    const pantry: Pantry = { arroz: { qty: 700, since: "2026-11-02" }, lechuga: { since: "2026-11-01" }, espinaca: { qty: 100, since: "2026-11-06" } };
    expect(pantryForPlanner(pantry, SATURDAY)).toEqual([
      { ingredientId: "arroz", qty: 700, daysLeft: 360 },
      { ingredientId: "espinaca", qty: 100, daysLeft: 3 },
    ]);
  });
});
