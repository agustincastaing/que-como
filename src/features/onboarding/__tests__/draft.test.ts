// The onboarding draft: a second run starts from the saved profile, not from a
// months-old first-run draft, and the first day stays inside a week that hasn't gone by.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { resetAppStateForTests, setState } from "@/lib/app-state";
import type { Profile } from "@/lib/types";
import { addDays, todayIso } from "@/lib/calendar";
import { budgetMovedTo, draftFromProfile, draftStart, loadDraft, newDraft, resolveBudget, sanitizeDraft, withWeek } from "../draft";

const profile: Profile = {
  adults: 3,
  kids: 0,
  budgetWeekly: 90000,
  diet: "omnivoro",
  avoidAllergens: ["gluten"],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["cena"],
  days: 5,
  leftovers: false,
  store: "carrefour",
};

beforeEach(async () => {
  resetAppStateForTests();
  await AsyncStorage.clear();
});

it("with a profile saved, a stale first-run draft is ignored: the answers come from the profile", async () => {
  await AsyncStorage.setItem("que-como:draft", JSON.stringify({ ...newDraft(), adults: 1, avoidAllergens: [], seed: 42 }));
  setState({ profile });
  const d = await loadDraft();
  expect(d).toMatchObject({ adults: 3, avoidAllergens: ["gluten"], store: "carrefour", fromProfile: true });
  // A new week, a new seed: the old one would bring back a past plan's id.
  expect(d.seed).not.toBe(42);
});

it("a second run in progress is resumed", async () => {
  setState({ profile });
  await AsyncStorage.setItem("que-como:draft", JSON.stringify({ ...newDraft(), adults: 4, fromProfile: true }));
  expect(await loadDraft()).toMatchObject({ adults: 4, fromProfile: true });
});

it("a second run in progress takes the dishes taken out from the profile: no step asks for them", async () => {
  setState({ profile: { ...profile, removedRecipes: ["guiso-de-lentejas"] } });
  await AsyncStorage.setItem("que-como:draft", JSON.stringify({ ...newDraft(), adults: 4, fromProfile: true }));
  expect((await loadDraft()).removedRecipes).toEqual(["guiso-de-lentejas"]);
});

it("without a profile (dropped at launch, the answers kept as a draft), the draft's own dishes taken out stay", async () => {
  await AsyncStorage.setItem("que-como:draft", JSON.stringify({ ...newDraft(), removedRecipes: ["guiso-de-lentejas"] }));
  expect((await loadDraft()).removedRecipes).toEqual(["guiso-de-lentejas"]);
});

it("without a profile, the first-run draft is resumed as before", async () => {
  await AsyncStorage.setItem("que-como:draft", JSON.stringify({ ...newDraft(), adults: 1 }));
  expect((await loadDraft()).adults).toBe(1);
});

it("the draft plans from its first day; an old \"Arrancar mañana\" draft starts tomorrow", () => {
  // Wednesday 18 of November 2026.
  expect(draftStart({ start: "2026-11-23", days: 5 }, "2026-11-18").getDate()).toBe(23);
  expect(draftStart({ start: undefined, days: 5 }, "2026-11-18").getDate()).toBe(18);
  // Gone by: back to the default week.
  expect(draftStart({ start: "2026-11-16", days: 5 }, "2026-11-18").getDate()).toBe(18);
  expect(sanitizeDraft({ startOffset: 1 }).start).toBe(addDays(todayIso(), 1));
  expect(sanitizeDraft({ startOffset: 7 }).start).toBeUndefined();
});

it("a resumed draft keeps its days inside a week that hasn't gone by", () => {
  // Saturday: five days don't fit before Sunday, so the week is the next one, Monday to Friday.
  expect(withWeek({ ...newDraft(), days: 5 }, "2026-11-21")).toMatchObject({ start: "2026-11-23", days: 5 });
  // Wednesday: the rest of this week.
  expect(withWeek({ ...newDraft(), days: 5 }, "2026-11-18")).toMatchObject({ start: "2026-11-18", days: 5 });
  expect(withWeek({ ...newDraft(), start: "2026-11-23", days: 5 }, "2026-11-18")).toMatchObject({ start: "2026-11-23", days: 5 });
});

describe("budgetMovedTo: a Vos edit that moves the budget says so", () => {
  const week = { ...profile, days: 7 };
  const top = resolveBudget(draftFromProfile(week, [], 1)).scale.max;
  const saved = { ...week, budgetWeekly: top };

  it("from 7 days to 3 the scale narrows: the budget is fitted to it, and the new amount comes back", () => {
    const draft = { ...draftFromProfile(saved, [], 1), days: 3, weekDays: 3 };
    const { budget, scale } = resolveBudget(draft);
    expect(budget).toBe(scale.max);
    expect(budget).toBeLessThan(top);
    expect(budgetMovedTo("dias", draft, saved)).toBe(budget);
  });

  it("nothing to say when the budget still fits, when it was the edit, or with no cap to keep", () => {
    const fits = { ...week, budgetWeekly: resolveBudget(draftFromProfile(week, [], 1)).scale.normal };
    expect(budgetMovedTo("tiempo", { ...draftFromProfile(fits, [], 1), time: "rapido" }, fits)).toBeNull();
    expect(budgetMovedTo("presupuesto", { ...draftFromProfile(saved, [], 1), days: 3 }, saved)).toBeNull();
    const cheapest = { ...saved, cheapest: true };
    expect(budgetMovedTo("dias", { ...draftFromProfile(cheapest, [], 1), days: 3 }, cheapest)).toBeNull();
  });
});

describe("«No quiero poner tope» is part of the household's answers", () => {
  const { finalProfile } = require("../draft");
  const { weekSummary } = require("@/lib/derive");

  it("is saved with the profile and comes back when the step is edited from Vos", () => {
    const profile: Profile = finalProfile({ ...newDraft(), noCap: true });
    expect(profile.noCap).toBe(true);
    expect(weekSummary(profile, "Coto").presupuesto.value).toBe("Sin tope");
    expect(draftFromProfile(profile, [], 1).noCap).toBe(true);
  });

  it("a profile with a budget doesn't carry the field (older saved profiles compare equal)", () => {
    expect("noCap" in finalProfile(newDraft())).toBe(false);
  });
});

describe("«Más verdura» and «Menos carne roja»", () => {
  const { profileFields } = require("@/lib/app-state-schema") as typeof import("@/lib/app-state-schema");
  const { finalProfile } = require("@/features/onboarding/draft") as typeof import("@/features/onboarding/draft");

  it("are only ever true or absent, as saved and as read back", () => {
    const p = finalProfile({ ...newDraft(), moreVeg: true, lessRedMeat: true, removedRecipes: ["pizza-casera"] });
    expect(p).toMatchObject({ moreVeg: true, lessRedMeat: true });
    // The same order in both: an untouched step compares equal to the saved profile.
    expect(JSON.stringify(profileFields(JSON.parse(JSON.stringify(p))).fields)).toBe(JSON.stringify(p));
    expect(JSON.stringify(finalProfile(draftFromProfile(p, [], 1)))).toBe(JSON.stringify(p));
    const plain = finalProfile(newDraft());
    expect("moreVeg" in plain || "lessRedMeat" in plain).toBe(false);
  });

  it("anything but true is dropped, and red meat only counts with «De todo»", () => {
    for (const bad of [false, "true", 1, null, {}]) {
      const { fields } = profileFields({ ...finalProfile(newDraft()), moreVeg: bad, lessRedMeat: bad });
      expect("moreVeg" in fields || "lessRedMeat" in fields).toBe(false);
    }
    const { fields } = profileFields({ ...finalProfile(newDraft()), diet: "pescetariano", moreVeg: true, lessRedMeat: true });
    expect(fields.moreVeg).toBe(true);
    expect("lessRedMeat" in fields).toBe(false);
    expect("lessRedMeat" in finalProfile({ ...newDraft(), diet: "vegano", lessRedMeat: true })).toBe(false);
  });

  it("a draft left half way keeps them", () => {
    expect(sanitizeDraft(JSON.parse(JSON.stringify({ ...newDraft(), moreVeg: true, lessRedMeat: true })))).toMatchObject({ moreVeg: true, lessRedMeat: true });
  });
});

it("a draft remembers the step it was left at, and it never reaches the profile", () => {
  const { finalProfile } = require("../draft");
  expect(sanitizeDraft({ ...newDraft(), at: "dieta" }).at).toBe("dieta");
  expect(sanitizeDraft({ ...newDraft(), at: 3 }).at).toBeUndefined();
  expect("at" in finalProfile({ ...newDraft(), at: "dieta" })).toBe(false);
});
