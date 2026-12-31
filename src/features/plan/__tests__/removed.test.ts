// «No proponerlo más» and the way back (Vos › Platos que sacaste).

import { draftFromProfile, finalProfile } from "@/features/onboarding/draft";
import { saveEditedStep } from "@/features/onboarding/commit";
import { getState, resetAppStateForTests, setState } from "@/lib/app-state";
import { decodeStoredState, STATE_VERSION, storedForm } from "@/lib/app-state-schema";
import { catalog, recipesById } from "@/lib/catalog";
import { cartTotal, eligibleRecipes, estimateCart, generatePlan, planBudget, replan } from "@/lib/planner";
import type { Plan, Profile } from "@/lib/types";
import { showToast } from "@/lib/ui-store";
import { planNextWeek, repeatWeek } from "../actions";
import { removeRecipe, restoreRecipe, undoRestore } from "../removed";

jest.mock("@/lib/ui-store", () => ({ ...jest.requireActual("@/lib/ui-store"), showToast: jest.fn() }));

const answers: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
// As the onboarding saves it.
const profile = finalProfile(draftFromProfile(answers, [], 1));
// Monday 2 to Friday 6 of November 2026; "today" is Wednesday 4.
const plan = generatePlan(profile, catalog, { seed: 1, startDate: new Date(2026, 10, 2, 12) });
const ids = (p: Plan | null) => p!.meals.map((m) => m.recipeId);
const toast = () => (showToast as jest.Mock).mock.lastCall!;
const undo = () => toast()[1].onClick();
const [monday, , , thursday] = ids(plan);

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 10, 4, 12), doNotFake: ["nextTick", "setImmediate"] });
  resetAppStateForTests();
  (showToast as jest.Mock).mockClear();
  setState({ profile, plan, history: [] });
});
afterEach(() => jest.useRealTimers());

it("takes the dish out of the week and puts another in its place, inside the budget; the other days stay", () => {
  removeRecipe(thursday, "swap");
  const after = ids(getState().plan);
  expect(getState().profile!.removedRecipes).toEqual([thursday]);
  expect(after).not.toContain(thursday);
  expect(after.filter((_, i) => i !== 3)).toEqual(ids(plan).filter((_, i) => i !== 3));
  expect(new Set(after).size).toBe(5);
  expect(cartTotal(estimateCart(getState().plan!, catalog))).toBeLessThanOrEqual(planBudget(profile));
  expect(toast()[0]).toBe(`Sacamos ${recipesById.get(thursday)!.name}. Lo recuperás en Vos.`);
});

it("undo brings back the dish and the week", () => {
  removeRecipe(thursday, "swap");
  undo();
  expect(getState()).toMatchObject({ plan });
  expect(getState().profile).toEqual(profile);
});

it("undo doesn't throw away a week planned in the meantime", () => {
  removeRecipe(thursday, "swap");
  const onClick = toast()[1].onClick;
  planNextWeek(getState().profile!);
  const next = getState().plan;
  onClick();
  expect(getState().plan).toBe(next);
  expect(getState().profile!.removedRecipes).toBeUndefined();
});

it("a dish already eaten keeps its day, also when the week is planned again", () => {
  removeRecipe(monday, "menu");
  expect(getState().plan).toBe(plan);
  const again = replan(plan, { ...getState().profile!, adults: 3 }, catalog, 2);
  expect(again.meals[0].recipeId).toBe(monday);
  expect(ids(again).slice(1)).not.toContain(monday);
});

it("no week brings it back until it's added again: neither a new one nor repeating the one that had it", () => {
  removeRecipe(thursday, "swap");
  for (let i = 0; i < 12; i++) {
    planNextWeek(getState().profile!);
    expect(ids(getState().plan)).not.toContain(thursday);
  }
  repeatWeek(getState().profile!, plan);
  expect(ids(getState().plan)).not.toContain(thursday);

  restoreRecipe(thursday);
  expect(getState().profile!.removedRecipes).toBeUndefined();
  repeatWeek(getState().profile!, plan);
  expect(ids(getState().plan)).toContain(thursday);
});

it("adding one back leaves the rest out and the week as it is; its undo takes it out again", () => {
  removeRecipe(monday, "menu");
  removeRecipe(thursday, "menu");
  const week = getState().plan;
  restoreRecipe(monday);
  expect(getState().profile!.removedRecipes).toEqual([thursday]);
  expect(getState().plan).toBe(week);
  undoRestore(monday);
  expect(getState().profile!.removedRecipes).toEqual([thursday, monday]);
});

it("tonight's dinner changes until it's been eaten, and at any hour when asked from its own swap sheet", () => {
  const tonight = ids(plan)[2];
  jest.setSystemTime(new Date(2026, 10, 4, 23));
  removeRecipe(tonight, "menu");
  expect(getState().plan).toBe(plan);
  expect(toast()[0]).toBe(`${recipesById.get(tonight)!.name} no sale más. Lo recuperás en Vos.`);
  undo();
  removeRecipe(tonight, "swap", { day: 2, meal: "cena" });
  expect(ids(getState().plan)).not.toContain(tonight);
  undo();
  jest.setSystemTime(new Date(2026, 10, 4, 20));
  removeRecipe(tonight, "menu");
  expect(ids(getState().plan)).not.toContain(tonight);
});

it("tonight's, taken out once eaten, still goes from its own swap sheet; that undo brings back only the week", () => {
  const tonight = ids(plan)[2];
  jest.setSystemTime(new Date(2026, 10, 4, 23));
  removeRecipe(tonight, "menu");
  removeRecipe(tonight, "swap", { day: 2, meal: "cena" });
  expect(ids(getState().plan)).not.toContain(tonight);
  undo();
  expect(getState().plan).toBe(plan);
  expect(getState().profile!.removedRecipes).toEqual([tonight]);
});

it("taken out again from a day already eaten: nothing to undo", () => {
  removeRecipe(monday, "menu");
  removeRecipe(monday, "menu");
  expect(toast()).toHaveLength(1);
  expect(getState().profile!.removedRecipes).toEqual([monday]);
});

it("on a tight budget, what takes its place neither repeats a dish of the week nor goes over the budget when it can be helped", () => {
  const homes: [Profile, number][] = [
    [{ ...profile, diet: "vegano", budgetWeekly: 42000 }, 0],
    [{ ...profile, budgetWeekly: 34000 }, 0.03],
    [{ ...profile, budgetWeekly: 40000 }, 0],
    [{ ...profile, avoidAllergens: ["gluten"], days: 7, budgetWeekly: 50000 }, 0.03],
  ];
  const cost = (p: Plan) => cartTotal(estimateCart(p, catalog));
  for (const [home, mayGoOver] of homes) {
    let over = 0;
    let n = 0;
    for (let seed = 1; seed <= 15; seed++) {
      const week = generatePlan(home, catalog, { seed, startDate: new Date(2026, 10, 9, 12) });
      if (cost(week) > planBudget(home) || new Set(ids(week)).size < week.meals.length) continue;
      for (const id of ids(week)) {
        setState({ profile: home, plan: week });
        removeRecipe(id, "menu");
        const after = getState().plan!;
        expect(new Set(ids(after)).size).toBe(week.meals.length);
        n++;
        if (home.diet !== "vegano" && cost(after) > planBudget(home)) over++;
      }
    }
    expect(n).toBeGreaterThan(20);
    expect(over / n).toBeLessThanOrEqual(mayGoOver);
  }
});

it("the last dish the household can eat stays", () => {
  const vegan: Profile = { ...profile, diet: "vegano" };
  const all = eligibleRecipes(vegan, catalog).map((r) => r.id);
  const last = all.pop()!;
  const left = { ...vegan, removedRecipes: all };
  setState({ profile: left, plan: generatePlan(left, catalog, { seed: 1, startDate: new Date(2026, 10, 2, 12) }) });
  removeRecipe(last, "menu");
  expect(getState().profile).toEqual(left);
  expect(toast()).toEqual(["Es el único plato que queda para tu casa."]);
});

it("survives a relaunch, without the ids the catalog no longer has", () => {
  removeRecipe(thursday, "menu");
  const stored = storedForm(getState());
  const same = decodeStoredState(JSON.stringify({ v: STATE_VERSION, data: stored }));
  expect(same.status).toBe("ok");
  expect(same.state.profile).toEqual(JSON.parse(JSON.stringify(getState().profile)));
  const gone = decodeStoredState(JSON.stringify({ v: STATE_VERSION, data: { ...stored, profile: { ...stored.profile, removedRecipes: ["ya-no-existe", thursday] } } }));
  expect(gone.state.profile!.removedRecipes).toEqual([thursday]);
  expect(gone.backup).toBe(false);
});

it("editing an answer from Vos keeps them out, and saving a step untouched doesn't plan the week again", () => {
  removeRecipe(thursday, "menu");
  const week = getState().plan;
  const saved = getState().profile!;
  expect(saveEditedStep("dieta", draftFromProfile(saved, [], 1), [])).toBeNull();
  expect(getState().plan).toBe(week);
  saveEditedStep("hogar", { ...draftFromProfile(saved, [], 1), adults: 4 }, []);
  expect(getState().profile!.removedRecipes).toEqual([thursday]);
  expect(ids(getState().plan)).not.toContain(thursday);
});
