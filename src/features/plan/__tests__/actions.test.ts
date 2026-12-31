// Starting the next week: "Planear la que viene", planning it again before it
// starts, "Repetir esta semana" and their undo.

import { type CartTweaks, getState, resetAppStateForTests, setState } from "@/lib/app-state";
import * as cartClient from "@/lib/cart-client";
import { catalog, ingredientsById } from "@/lib/catalog";
import { estimateFor } from "@/lib/derive";
import type { PantryItem } from "@/lib/pantry";
import { isoDay } from "@/lib/calendar";
import { boughtAmount, effectiveShelfLife, generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";
import { wantReview } from "@/lib/store-review";
import { showToast } from "@/lib/ui-store";
import { cookedRecipeIds, tailOf } from "@/lib/weeks";
import { applySwap, mealsToRebuild, overridesAfter, planNextWeek, regenerateWeek, repeatWeek } from "../actions";

jest.mock("@/lib/store-review", () => ({ wantReview: jest.fn() }));
jest.mock("@/lib/ui-store", () => ({ ...jest.requireActual("@/lib/ui-store"), showToast: jest.fn() }));

const profile: Profile = {
  adults: 2,
  kids: 0,
  budgetWeekly: 60000,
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
// Monday 2 to Friday 6 of November 2026; "today" is Thursday 5.
const current = generatePlan(profile, catalog, { seed: 1, startDate: new Date(2026, 10, 2, 12) });
// Arroz keeps for a year; the lechuga, ticked on Monday, is gone by Saturday.
const tweaks: CartTweaks = {
  pantry: { arroz: { since: "2026-11-02" }, lechuga: { since: "2026-11-02" } },
  productChoice: { "coto:arroz": "1" },
  qtyOverride: { arroz: 2000 },
};
const undo = () => (showToast as jest.Mock).mock.lastCall![1].onClick();

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 10, 5, 12), doNotFake: ["nextTick", "setImmediate"] });
  resetAppStateForTests();
  (showToast as jest.Mock).mockClear();
  setState({ profile, plan: current, tweaks, history: [] });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("planNextWeek", () => {
  it("asks for a review after a week that was lived, not after one that started today nor when one planned ahead is planned again", () => {
    const want = wantReview as jest.Mock;
    want.mockClear();
    setState({ plan: generatePlan({ ...profile, days: 1 }, catalog, { seed: 1, startDate: new Date(2026, 10, 5, 12) }) });
    planNextWeek(profile);
    expect(want).not.toHaveBeenCalled();
    setState({ plan: current });
    planNextWeek(profile);
    expect(want.mock.calls).toEqual([[getState().plan!.id]]);
    planNextWeek(profile);
    expect(want).toHaveBeenCalledTimes(1);
  });

  it("a week planned before the Monday row (7 days from a Thursday) is followed by one cut at Sunday, and the toast says so", () => {
    const week = { ...profile, days: 7 };
    // Thursday 29 of October to Wednesday 4 of November; today is Thursday 5.
    setState({ profile: week, plan: generatePlan(week, catalog, { seed: 1, startDate: new Date(2026, 9, 29, 12) }) });
    planNextWeek(week);
    const st = getState();
    expect(st.plan!.startDate).toBe("2026-11-05");
    expect(st.profile).toMatchObject({ days: 4, weekDays: 7 });
    expect((showToast as jest.Mock).mock.lastCall![0]).toBe("Armamos la semana nueva, de hoy al domingo.");
    // Undo brings the old profile back too.
    undo();
    expect(getState().profile).toEqual(week);
  });

  it.each([
    ["2026-10-28", "Armamos la semana nueva, del viernes 6 al domingo."],
    ["2026-10-30", "Armamos la semana nueva, solo para el domingo 8."],
  ])("names the days of a week cut at Sunday, in a line that fits the toast (%s)", (from, said) => {
    const [y, m, d] = from.split("-").map(Number);
    const long = { ...profile, days: 7 };
    const plan = generatePlan(long, catalog, { seed: 1, startDate: new Date(y, m - 1, d, 12) });
    setState({ profile: long, plan: { ...plan, meals: [...plan.meals, { ...plan.meals[0], day: 8 }] } });
    planNextWeek(long);
    expect((showToast as jest.Mock).mock.lastCall![0]).toBe(said);
  });

  it("archives the week, starts the Monday after a Monday-to-Friday week and resets the week's tweaks", () => {
    planNextWeek(profile);
    const st = getState();
    expect(st.history).toEqual([current]);
    expect(st.plan!.startDate).toBe("2026-11-09");
    expect(st.tweaks).toMatchObject({ productChoice: { "coto:arroz": "1" }, qtyOverride: {} });
    // The arroz keeps; the lechuga went off on Friday.
    expect(st.tweaks.pantry.arroz).toEqual({ since: "2026-11-02" });
    expect(st.tweaks.pantry).not.toHaveProperty("lechuga");
    // Thursday and Friday of the old week are still on screen.
    expect(tailOf(st.history, st.plan, profile)!.meals.map((m) => m.day)).toEqual([3, 4]);
    expect((showToast as jest.Mock).mock.lastCall![0]).toBe("Armamos la semana nueva: arranca el lunes 9.");
  });

  it("credits no leftover packs when the list never went to the store", () => {
    planNextWeek(profile);
    expect(getState().tweaks.pantry).toEqual({ arroz: { since: "2026-11-02" } });
  });

  it("adds what the week's packs left over (and that keeps until Saturday) to the pantry", () => {
    setState({ tweaks: { ...tweaks, shoppedFor: current.id } });
    planNextWeek(profile);
    expect(getState().tweaks.shoppedFor).toBeUndefined();
    const { pantry } = getState().tweaks;
    const expected: Record<string, PantryItem> = { arroz: { since: "2026-11-02" } };
    for (const line of estimateFor(current, tweaks.pantry)) {
      const ing = ingredientsById.get(line.ingredientId)!;
      const extra = boughtAmount(line, ing) - line.needed;
      const keeps = effectiveShelfLife(ing) > 5; // bought Monday 2, next week starts Saturday 7
      if (extra >= ing.pack.size * 0.1 && keeps) expected[ing.id] = { qty: ing.pack.unit === "u" ? Math.round(extra * 10) / 10 : Math.round(extra), since: current.startDate };
    }
    expect(Object.keys(expected).length).toBeGreaterThan(1);
    expect(pantry).toEqual(expected);
  });

  it("uses what the store cart actually bought when it's known", () => {
    const line = estimateFor(current, tweaks.pantry).find((l) => !ingredientsById.get(l.ingredientId)!.soldByWeight && effectiveShelfLife(ingredientsById.get(l.ingredientId)!) > 5)!;
    const ing = ingredientsById.get(line.ingredientId)!;
    jest.spyOn(cartClient, "boughtByCart").mockReturnValue(new Map([[line.ingredientId, line.needed + ing.pack.size]]));
    setState({ tweaks: { ...tweaks, shoppedFor: current.id } });
    planNextWeek(profile);
    expect(getState().tweaks.pantry[line.ingredientId]?.qty).toBe(ing.pack.size);
  });

  it("undo puts everything back", () => {
    planNextWeek(profile);
    undo();
    expect(getState()).toMatchObject({ plan: current, history: [], tweaks });
  });

  it("planning it again before it starts replaces it in place, without archiving it", () => {
    planNextWeek(profile);
    const first = getState().plan!;
    planNextWeek(profile);
    const st = getState();
    expect(st.history).toEqual([current]);
    expect(st.plan!.id).not.toBe(first.id);
    expect(st.plan!.startDate).toBe(first.startDate);
  });

  it("after the week ended, starts today", () => {
    jest.setSystemTime(new Date(2026, 10, 10, 9));
    planNextWeek(profile);
    expect(getState().plan!.startDate).toBe(isoDay(new Date(2026, 10, 10)));
    expect((showToast as jest.Mock).mock.lastCall![0]).toBe("Armamos la semana nueva: arranca hoy.");
  });
});

describe("repeatWeek", () => {
  it("plans the same dishes as the next week", () => {
    repeatWeek(profile, current);
    const st = getState();
    expect(new Set(cookedRecipeIds(st.plan!))).toEqual(new Set(cookedRecipeIds(current)));
    expect(st.plan!.startDate).toBe("2026-11-09");
    expect(st.history[0]).toBe(current);
  });
});

describe("regenerateWeek", () => {
  it("only forgets amounts set by hand: what's at home is still at home", () => {
    regenerateWeek(profile, current);
    expect(getState().tweaks).toEqual({ ...tweaks, qtyOverride: {} });
    expect(getState().history).toEqual([]);
    undo();
    expect(getState()).toMatchObject({ plan: current, tweaks });
  });

  it("undo keeps ticks made in the cart since", () => {
    planNextWeek(profile);
    const ticked = { ...getState().tweaks, pantry: { arroz: { since: "2026-11-02" }, leche: { since: "2026-11-05" } } };
    setState({ tweaks: ticked });
    undo();
    expect(getState()).toMatchObject({ plan: current, history: [], tweaks: ticked });
  });

  it("mid-week, keeps the days already eaten and ends on the same day", () => {
    // "Today" is Thursday 5: Monday to Wednesday (days 0 to 2) were eaten.
    regenerateWeek(profile, current);
    const next = getState().plan!;
    expect(next.startDate).toBe(current.startDate);
    expect(next.id).not.toBe(current.id);
    const eaten = (p: typeof current) => p.meals.filter((m) => m.day < 3).map((m) => [m.day, m.meal, m.recipeId]);
    expect(eaten(next)).toEqual(eaten(current));
    expect(Math.max(...next.meals.map((m) => m.day))).toBe(Math.max(...current.meals.map((m) => m.day)));
    // The rest of the week gets other dishes, none repeating what was already eaten.
    const rest = next.meals.filter((m) => m.day >= 3 && !m.fromLeftovers).map((m) => m.recipeId);
    expect(rest).toHaveLength(2);
    for (const id of rest) expect(eaten(current).map(([, , r]) => r)).not.toContain(id);
  });

  it("counts only the dishes still ahead for the confirmation", () => {
    expect(mealsToRebuild(current)).toBe(2);
    expect(mealsToRebuild(current, new Date(2026, 10, 1, 12))).toBe(5);
  });

  it("rebuilds a week planned ahead from its own start, not from today", () => {
    planNextWeek(profile);
    const ahead = getState().plan!;
    regenerateWeek(profile, ahead);
    expect(getState().plan!.startDate).toBe(ahead.startDate);
    expect(getState().history).toEqual([current]);
  });
});

describe("applySwap", () => {
  it("drops the amounts set by hand for what the swapped dish used, keeps the rest", () => {
    const cena = current.meals.find((m) => !m.fromLeftovers)!;
    const old = catalog.recipes.find((r) => r.id === cena.recipeId)!;
    const other = catalog.recipes.find((r) => r.id !== old.id && !current.meals.some((m) => m.recipeId === r.id))!;
    const onlyOld = old.ingredients.map((i) => i.ingredientId).find((id) => !current.meals.some((m) => m !== cena && catalog.recipes.find((r) => r.id === m.recipeId)!.ingredients.some((i) => i.ingredientId === id)))!;
    const untouched = estimateFor(current).find((l) => !l.usedBy.includes(old.id) && !other.ingredients.some((i) => i.ingredientId === l.ingredientId))!.ingredientId;
    setState({ tweaks: { ...tweaks, qtyOverride: { [onlyOld]: 999, [untouched]: 123 } } });
    applySwap(current, cena.day, cena.meal, other.id);
    expect(getState().tweaks.qtyOverride).toEqual({ [untouched]: 123 });
    expect(overridesAfter({ [untouched]: 1 }, current, current)).toEqual({ [untouched]: 1 });
    undo();
    expect(getState().tweaks.qtyOverride).toEqual({ [onlyOld]: 999, [untouched]: 123 });
  });
});
