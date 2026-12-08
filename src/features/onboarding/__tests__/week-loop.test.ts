// A week that starts mid-week is shorter than the household's: the budget is
// for a full week, "¿Cuándo arrancamos?" keeps the last day picked, the next
// week is full again from Monday, and a week that's over isn't stretched.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { getState, resetAppStateForTests, setState } from "@/lib/app-state";
import { profileFields } from "@/lib/app-state-schema";
import { catalog } from "@/lib/catalog";
import { generatePlan, planBudget } from "@/lib/planner";
import { profileForWeek } from "@/lib/weeks";
import type { Profile } from "@/lib/types";
import { commitOnboarding, saveEditedStep } from "../commit";
import { finalProfile, newDraft, resolveBudget, takeStart, withWeek } from "../draft";

const profile: Profile = {
  adults: 2,
  kids: 0,
  budgetWeekly: 50000,
  diet: "omnivoro",
  avoidAllergens: [],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["cena"],
  days: 3,
  weekDays: 5,
  leftovers: false,
  store: "coto",
};

beforeEach(async () => {
  resetAppStateForTests();
  await AsyncStorage.clear();
});

it("a short first week gets its share of the weekly budget", () => {
  expect(planBudget(profile)).toBe(30000);
  expect(planBudget({ ...profile, weekDays: undefined })).toBe(50000);
});

it("the budget step scales for the full week, not for the days left this one", () => {
  const short = resolveBudget({ ...newDraft(), days: 3, weekDays: 5 });
  const full = resolveBudget({ ...newDraft(), days: 5, weekDays: 5 });
  expect(short.scale).toEqual(full.scale);
});

it("the next week after a Thursday-to-Sunday one is the full week again", () => {
  // Monday 23 of November 2026: five days, Monday to Friday.
  expect(profileForWeek({ ...profile, days: 4 }, new Date(2026, 10, 23, 12))).toMatchObject({ days: 5 });
  expect(profileForWeek({ ...profile, days: 4 }, new Date(2026, 10, 23, 12)).weekDays).toBeUndefined();
  // A week planned before the Monday row, 7 days from a Thursday: cut at Sunday, the full 7 kept for later.
  expect(profileForWeek({ ...profile, days: 7, weekDays: undefined }, new Date(2026, 10, 19, 12))).toMatchObject({ days: 4, weekDays: 7 });
});

it("weekDays survives a reload only when it says something", () => {
  expect(profileFields(profile).fields.weekDays).toBe(5);
  expect(profileFields({ ...profile, weekDays: 3 }).fields.weekDays).toBeUndefined();
  expect(profileFields({ ...profile, weekDays: 9 }).fields.weekDays).toBeUndefined();
});

it('"¿Cuándo arrancamos?" starts later but keeps the last day picked', () => {
  jest.useFakeTimers({ now: new Date(2026, 10, 18, 12), doNotFake: ["setTimeout", "setInterval", "nextTick", "setImmediate", "queueMicrotask"] });
  try {
    // Miércoles 18 to domingo 22; the promo day sheet says "Arrancar el viernes 20".
    commitOnboarding({ ...newDraft(), start: "2026-11-18", days: 5, weekDays: 5 }, new Date(2026, 10, 20, 12), []);
    expect(getState().profile).toMatchObject({ days: 3, weekDays: 5 });
    expect(takeStart().getDate()).toBe(20);
  } finally {
    jest.useRealTimers();
  }
});

it("editing the days of a week that's over saves the answer and leaves that week alone", () => {
  const old = generatePlan({ ...profile, days: 5, weekDays: undefined }, catalog, { seed: 1, startDate: new Date(2020, 0, 6, 12) });
  setState({ profile: { ...profile, days: 5, weekDays: undefined }, plan: old });
  const undo = saveEditedStep("dias", { ...newDraft(), ...profile, days: 3, weekDays: 3, budgetTouched: true }, []);
  expect(undo).toBeNull();
  expect(getState().plan).toBe(old);
  expect(getState().profile!.days).toBe(3);
});

it("a draft finished the morning after keeps a run that hasn't gone by, and the full week", () => {
  // Started Wednesday 18 (miércoles a domingo), finished Thursday 19.
  const d = withWeek({ ...newDraft(), start: "2026-11-18", days: 5, weekDays: 5 }, "2026-11-19");
  expect(d).toMatchObject({ start: "2026-11-19", days: 4, weekDays: 5 });
  expect(finalProfile(d)).toMatchObject({ days: 4, weekDays: 5 });
});

it('changing only "Después, por semana" from Vos keeps this week as it is', () => {
  const plan = generatePlan(profile, catalog, { seed: 1, startDate: new Date() });
  // As finishing the onboarding saves it (finalProfile writes `cheapest`).
  setState({ profile: { ...profile, cheapest: false }, plan });
  const undo = saveEditedStep("dias", { ...newDraft(), ...profile, weekDays: 7, budgetTouched: true }, []);
  expect(undo).toBeNull();
  expect(getState().plan).toBe(plan);
  expect(getState().profile).toMatchObject({ days: 3, weekDays: 7 });
});

it("lowering the budget from Vos plans the week again (it used to save the number and leave a week that went over)", () => {
  const rich: Profile = { ...profile, days: 5, weekDays: undefined, budgetWeekly: 120000, cheapest: false };
  const plan = generatePlan(rich, catalog, { seed: 1, startDate: new Date() });
  setState({ profile: rich, plan });
  const low = resolveBudget({ ...newDraft(), ...rich, budgetTouched: true, budgetWeekly: 1 }).scale.min;
  const undo = saveEditedStep("presupuesto", { ...newDraft(), ...rich, budgetWeekly: low, budgetTouched: true }, []);
  expect(getState().profile!.budgetWeekly).toBe(low);
  expect(undo).not.toBeNull();
  expect(getState().plan).not.toBe(plan);
});

it("raising the budget keeps a week that already fits", () => {
  const before: Profile = { ...profile, days: 5, weekDays: undefined, budgetWeekly: 60000, cheapest: false };
  const plan = generatePlan(before, catalog, { seed: 1, startDate: new Date() });
  setState({ profile: before, plan });
  const undo = saveEditedStep("presupuesto", { ...newDraft(), ...before, budgetWeekly: 90000, budgetTouched: true }, []);
  expect(undo).toBeNull();
  expect(getState().plan).toBe(plan);
  expect(getState().profile!.budgetWeekly).toBe(90000);
});
