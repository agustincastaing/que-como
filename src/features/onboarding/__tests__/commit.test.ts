// Finishing the onboarding and saving one step edited from Vos (commit.ts).

import { getState, markShopped, resetAppStateForTests, setState } from "@/lib/app-state";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";
import { nextPreview } from "@/features/table/week-preview";
import { addDays, dayDate, isoDay } from "@/lib/calendar";
import { commitOnboarding, saveEditedStep } from "../commit";
import { type Draft, draftFromProfile, draftStart, finalProfile, newDraft, planFor, takePlan, takeStart, waitsForNextWeek } from "../draft";

const answers: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
// As the onboarding saves it: opening a step and saving it untouched gives this same profile.
const profile = finalProfile(draftFromProfile(answers, [], 1));

// «Sumar cosas» said «Guardamos el cambio.» and kept nothing: what's at home isn't in the profile, so the step
// looked like one where nothing had changed.
it("«Lo que ya tenés»: what was ticked goes into the pantry, and the week stays as it was", () => {
  resetAppStateForTests();
  const plan = generatePlan(profile, catalog, { seed: 1 });
  setState({ profile, plan });
  expect(saveEditedStep("casa", draftFromProfile(profile, ["arroz", "huevos"], 1), [])).toBeNull();
  expect(Object.keys(getState().tweaks.pantry)).toEqual(["arroz", "huevos"]);
  expect(getState().plan).toBe(plan);
  // And what is unticked comes out.
  saveEditedStep("casa", draftFromProfile(profile, ["huevos"], 1), []);
  expect(Object.keys(getState().tweaks.pantry)).toEqual(["huevos"]);
});

it("the onboarding again: of what was added to the list by hand, only what wasn't bought stays", () => {
  resetAppStateForTests();
  const yerba = { id: "yerba", name: "Yerba", picked: false };
  setState({ tweaks: { ...getState().tweaks, extras: [{ id: "pan", name: "Pan", picked: true }, yerba] } });
  commitOnboarding({ ...newDraft(), seed: 4, days: 5, weekDays: 5 }, null, []);
  expect(getState().tweaks.extras).toEqual([yerba]);
});

describe("«Más verdura» and «Menos carne roja», edited from Vos", () => {
  const home = finalProfile(draftFromProfile({ ...answers, budgetWeekly: 60000 }, [], 1));
  const plan = generatePlan(home, catalog, { seed: 5 });
  const edit = (over: Partial<Draft>): Draft => ({ ...draftFromProfile(getState().profile!, [], 5), ...over });
  beforeEach(() => {
    resetAppStateForTests();
    setState({ profile: home, plan });
  });

  it("before shopping, the week is planned again, and it can be undone", () => {
    const d = edit({ moreVeg: true });
    expect(waitsForNextWeek("dieta", d)).toBe(false);
    const done = saveEditedStep("dieta", d, []);
    expect(getState().profile!.moreVeg).toBe(true);
    expect(getState().plan!.meals).not.toEqual(plan.meals);
    done!.undo();
    expect(getState().plan).toBe(plan);
    expect(getState().profile).toBe(home);
  });

  it("with the shopping done, the week stays and it's for the next ones", () => {
    markShopped();
    for (const over of [{ moreVeg: true }, { moreVeg: true, lessRedMeat: true }, { moreVeg: undefined }] as Partial<Draft>[]) {
      const d = edit(over);
      expect(waitsForNextWeek("dieta", d)).toBe(true);
      expect(saveEditedStep("dieta", d, [])).toBeNull();
      expect(getState().profile).toEqual(finalProfile(d));
      expect(getState().plan).toBe(plan);
    }
    expect("moreVeg" in getState().profile!).toBe(false);
  });

  it("with the shopping done, another diet still plans the week again", () => {
    markShopped();
    const d = edit({ diet: "vegetariano", moreVeg: true });
    expect(waitsForNextWeek("dieta", d)).toBe(false);
    expect(saveEditedStep("dieta", d, [])).not.toBeNull();
  });

  it("nothing changed: nothing to say", () => {
    markShopped();
    expect(waitsForNextWeek("dieta", edit({}))).toBe(false);
  });

  it("going vegetarian takes «Menos carne roja» out", () => {
    saveEditedStep("dieta", edit({ moreVeg: true, lessRedMeat: true }), []);
    expect(getState().profile!.lessRedMeat).toBe(true);
    saveEditedStep("dieta", edit({ diet: "vegetariano" }), []);
    expect("lessRedMeat" in getState().profile!).toBe(false);
    expect(getState().profile!.moreVeg).toBe(true);
  });
});

describe("the week on the table is the one the household gets", () => {
  const draft: Draft = { ...newDraft(), seed: 4, days: 5, weekDays: 5 };
  beforeAll(() => jest.useFakeTimers({ now: new Date(2026, 11, 21, 12) }));
  afterAll(() => jest.useRealTimers());
  beforeEach(() => resetAppStateForTests());

  it("as it is, when it starts the day that was picked", () => {
    const table = nextPreview(null, draft).plan;
    commitOnboarding(draft, null, [], table);
    expect(takePlan()).toBe(table);
    // Once: a second visit to the generating screen plans its own.
    expect(takePlan()).toBeNull();
  });

  it("not when a later start is picked: the saving that was promised is for the planner's own shorter week", () => {
    const table = nextPreview(null, draft).plan;
    commitOnboarding(draft, dayDate(addDays(table.startDate, 2)), [], table);
    expect(takePlan()).toBeNull();
    expect(isoDay(takeStart())).toBe(addDays(table.startDate, 2));
  });

  it("over a week being eaten, its dishes count as recent already on the table", () => {
    let repeated = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const d = { ...draft, seed };
      const now = planFor(finalProfile(d), seed, { startDate: draftStart(d) });
      setState({ profile: finalProfile(d), plan: now });
      const table = nextPreview(null, d).plan;
      repeated += table.meals.filter((m) => now.meals.some((x) => x.recipeId === m.recipeId)).length;
    }
    // The same seed over the same answers would repeat all 100 without it.
    expect(repeated).toBeLessThan(30);
  });
});
