// The list to buy in person: what a tick means, when it comes undone, and what it leaves for next week.

import { decodeStoredState, storedForm } from "../app-state-schema";
import { type CartTweaks, tweaksForNewWeek } from "../app-state";
import { todayIso } from "../calendar";
import { tweakAtHome } from "../cart-tweaks";
import { catalog, ingredientsById } from "../catalog";
import { generatePlan, replaceMeal, replan } from "../planner";
import { amountLabel, avoidPhrase, shoppingAisles, type ShoppingLine, shoppingLines, taccNote, tweakPicked } from "../shopping-list";
import type { Plan, Profile } from "../types";

const profile: Profile = {
  adults: 2,
  kids: 0,
  budgetWeekly: 90000,
  diet: "omnivoro",
  avoidAllergens: [],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["cena"],
  days: 5,
  leftovers: false,
  store: "coto",
};
const plan = generatePlan(profile, catalog, { seed: 3, startDate: new Date(2026, 10, 2, 12) });
const nextStart = new Date(2026, 10, 7, 12);
const clean: CartTweaks = { pantry: {}, productChoice: {}, qtyOverride: {} };

const week = (...recipes: string[]): Plan => ({ ...plan, id: "w", meals: recipes.map((recipeId, day) => ({ day, meal: "cena" as const, recipeId, portions: 2 })) });
const line = (p: Plan, t: CartTweaks, id: string) => shoppingLines(p, t).find((l) => l.ingredientId === id) as ShoppingLine;
const tick = (t: CartTweaks, p: Plan, ...ids: string[]) => ids.reduce((acc, id) => tweakPicked(acc, p, line(p, acc, id), true), t);
const tickAll = (t: CartTweaks, p: Plan) => tick(t, p, ...shoppingLines(p, t).map((l) => l.ingredientId));
const pending = (p: Plan, t: CartTweaks) => shoppingLines(p, t).flatMap((l) => (l.picked ? [] : [l.ingredientId]));

describe("the list", () => {
  it("has what is left to buy, in the amounts to look for on a shelf", () => {
    const p = week("tarta-de-atun", "guiso-de-lentejas");
    expect(line(p, clean, "atun-lata")).toMatchObject({ name: "Atún en lata (lomitos al natural)", picked: false });
    expect(line(p, clean, "cebolla").amount).toMatch(/^\d+ g$|kg$/);
    // Whole at home: not on the list.
    expect(line(p, { ...clean, pantry: { cebolla: { since: todayIso() } } }, "cebolla")).toBeUndefined();
  });

  it("uses the amount set by hand in Compras, also without any store answer", () => {
    const p = week("tarta-de-atun");
    const four = { ...clean, qtyOverride: { "atun-lata": 680 } };
    expect(line(p, four, "atun-lata")).toMatchObject({ amount: "4 latas de 170 g", buys: 680 });
  });

  it("reads as at the counter, for one or several of every ingredient", () => {
    const say = (id: string, packs: number) => amountLabel(ingredientsById.get(id)!.pack.size * packs, ingredientsById.get(id)!);
    expect(["ajo", "acelga", "palta", "huevos", "tapas-tarta", "lentejas-lata", "arroz", "wraps", "caldo-verdura", "pure-tomate"].map((id) => [say(id, 1), say(id, 2)])).toEqual([
      ["1 cabeza (~50 g)", "2 cabezas (~50 g)"],
      ["1 atado (~500 g)", "2 atados (~500 g)"],
      ["1 palta", "2 paltas"],
      ["1 docena", "2 docenas"],
      ["2 tapas", "2 paquetes de 2 tapas"],
      ["lata 300 g", "2 latas de 300 g"],
      ["1 kg", "2 de 1 kg"],
      ["paquete de 10", "2 paquetes de 10"],
      ["caja de 12", "2 cajas de 12"],
      ["brik 520 g", "2 briks de 520 g"],
    ]);
    for (const l of shoppingLines(week(...catalog.recipes.map((r) => r.id)), clean)) {
      expect(l.name).not.toMatch(/\sx\d+\)?$|\d+ L$/);
      expect(l.amount).not.toMatch(/[×]|x\d/);
    }
  });

  it("goes by aisle and by name, and ticking moves nothing", () => {
    const order = (t: CartTweaks) => shoppingAisles(shoppingLines(plan, t)).map((a) => [a.id, a.lines.map((l) => l.ingredientId)]);
    const first = shoppingLines(plan, clean)[0].ingredientId;
    expect(order(tick(clean, plan, first))).toEqual(order(clean));
  });
});

describe("a tick", () => {
  it("leaves the pantry and the amounts of Compras alone, and comes off", () => {
    const id = shoppingLines(plan, clean)[0].ingredientId;
    const on = tick(clean, plan, id);
    expect(on).toMatchObject({ pantry: {}, qtyOverride: {} });
    expect(line(plan, on, id).picked).toBe(true);
    expect(line(plan, tweakPicked(on, plan, line(plan, on, id), false), id).picked).toBe(false);
  });

  it("holds after a swap while the pack bought still covers it, and comes back when it doesn't", () => {
    // Two people: fajitas take part of a pack of ten wraps.
    const one = week("fajitas-de-pollo");
    const bought = tick(clean, one, "wraps");
    expect(bought.picked!.items.wraps).toBe(10);
    const need = (n: number): Plan => ({ ...one, meals: one.meals.map((m) => ({ ...m, portions: n })) });
    expect(line(need(4), bought, "wraps").picked).toBe(true);
    expect(line(need(12), bought, "wraps").picked).toBe(false);
  });

  it("by weight, it's ticked only while the row asks for what was bought", () => {
    // 80 g each: 200 g of lettuce in the trolley aren't the 300 g the row asks for with one more plate.
    const salad = (portions: number): Plan => ({ ...plan, meals: [{ day: 0, meal: "cena", recipeId: "milanesas-de-pollo-con-ensalada", portions }] });
    const two = tick(clean, salad(2), "lechuga");
    expect(line(salad(2), two, "lechuga")).toMatchObject({ amount: "200 g", picked: true });
    expect(line(salad(2.5), two, "lechuga")).toMatchObject({ amount: "200 g", picked: true });
    expect(line(salad(3), two, "lechuga")).toMatchObject({ amount: "300 g", picked: false });
  });

  it("a swapped-in dish brings its own ingredients, still to buy", () => {
    const p = week("bife-con-ensalada", "tortilla-de-papa");
    const done = tickAll(clean, p);
    expect(pending(p, done)).toEqual([]);
    expect(pending(replaceMeal(p, 1, "cena", "tarta-de-atun", true), done)).toContain("atun-lata");
  });

  it("survives «Rearmar» (another plan id, same week) and belongs to no other week", () => {
    const some = tick(clean, plan, ...shoppingLines(plan, clean).map((l) => l.ingredientId));
    const again = replan(plan, profile, catalog, 0, [], { seed: 99, keepPicked: false });
    expect(again.id).not.toBe(plan.id);
    const shared = shoppingLines(again, some).filter((l) => l.picked);
    expect(shared.length).toBeGreaterThan(0);
    expect(pending({ ...plan, startDate: "2026-11-09" }, some)).toHaveLength(shoppingLines(plan, clean).length);
  });
});

it("a new week starts with nothing ticked", () => {
  expect(tweaksForNewWeek(tickAll(clean, plan), { start: nextStart, finished: plan })).not.toHaveProperty("picked");
});

it("ticks never count what's at home twice: an amount noted in Compras after buying leaves nothing over", () => {
  const p = week("tarta-de-atun");
  const bought = { ...tick(clean, p, "atun-lata"), shoppedFor: p.id };
  const roll = (t: CartTweaks) => tweaksForNewWeek(t, { start: nextStart, finished: p }).pantry["atun-lata"];
  expect(roll(bought)).toEqual(roll({ ...clean, shoppedFor: p.id }));
  const noted = tweakAtHome(bought, "atun-lata", 170, new Date(2026, 10, 3, 12), "2026-11-03");
  expect(roll(noted)).toEqual(roll(tweakAtHome({ ...clean, shoppedFor: p.id }, "atun-lata", 170, new Date(2026, 10, 3, 12), "2026-11-03")));
});

describe("saved on the phone", () => {
  const state = (picked: unknown) => {
    const data = { ...storedForm({ profile, plan, store: "coto", tweaks: clean, history: [], wallet: null, capUsage: [] }) };
    return decodeStoredState(JSON.stringify({ v: 5, data: { ...data, tweaks: { ...data.tweaks, picked } } }));
  };

  it("comes back as it was, without a new version", () => {
    const picked = { week: plan.startDate, items: { cebolla: 500 } };
    expect(state(picked)).toMatchObject({ status: "ok", state: { tweaks: { picked } } });
  });

  it("drops what it can't trust and never the rest of the state", () => {
    expect(state({ week: plan.startDate, items: { cebolla: 500, nada: 3, arroz: -1, papa: "x" } }).state.tweaks.picked).toEqual({ week: plan.startDate, items: { cebolla: 500 } });
    for (const bad of [7, [], { items: {} }, { week: "ayer", items: {} }, { week: plan.startDate }]) {
      const r = state(bad);
      expect(r.state.tweaks.picked).toBeUndefined();
      expect(r.state.plan?.id).toBe(plan.id);
      expect(r.backup).toBe(false);
    }
  });
});

describe("what to look for on the label", () => {
  it("every ingredient that isn't fresh asks for the Sin TACC one; meat and fish, for the plain cut", () => {
    const notes = new Map<string | null, string[]>();
    for (const i of catalog.ingredients.values()) notes.set(taccNote(i.id, i.category), [...(notes.get(taccNote(i.id, i.category)) ?? []), i.id]);
    const grows = [...catalog.ingredients.values()].filter((i) => i.category === "verduleria").map((i) => i.id);
    expect(new Set(notes.get(null))).toEqual(new Set([...grows, "huevos"]));
    expect(notes.get("Sin rebozar ni adobar")).toEqual(expect.arrayContaining(["nalga", "merluza-filet"]));
    expect(notes.get("Fijate que diga Sin TACC")).toEqual(expect.arrayContaining(["chorizo-colorado", "jamon-cocido", "arroz"]));
  });

  it("names the other allergens, and leaves gluten to its rows", () => {
    expect(avoidPhrase(["mani", "huevo"])).toBe("maní ni huevo");
    expect(avoidPhrase(["gluten", "lacteos"])).toBe("lácteos");
    expect(avoidPhrase(["gluten"])).toBe("");
  });
});
