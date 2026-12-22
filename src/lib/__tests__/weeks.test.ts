// The week-to-week loop: when "Planear la que viene" shows, where the next week
// starts, the history it keeps and the days left of the previous week.

import { HISTORY_MAX } from "@/lib/app-state-schema";
import { catalog, recipes } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import type { Plan, Profile } from "@/lib/types";
import { archive, canPlanNext, cookedRecipeIds, isUpcoming, lastDay, nextWeekStart, planNextReminder, recentRecipeIds, smallPoolRepeats, tailOf } from "@/lib/weeks";

const profile: Profile = {
  adults: 2,
  kids: 0,
  budgetWeekly: 60000,
  diet: "omnivoro",
  avoidAllergens: [],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["almuerzo", "cena"],
  days: 5,
  leftovers: true,
  store: "coto",
};

// Monday 2 to Friday 6 of November 2026.
const week = generatePlan(profile, catalog, { seed: 1, startDate: new Date(2026, 10, 2, 12) });
const on = (day: number, h = 12) => new Date(2026, 10, day, h);
const ymd = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];

describe("canPlanNext", () => {
  it("shows in the last two days and after the week ends, never before it starts", () => {
    expect(lastDay(week)).toBe(4);
    expect([1, 2, 3, 4, 5, 6, 7, 8, 10].map((d) => canPlanNext(week, on(d)))).toEqual([false, false, false, false, true, true, true, true, true]);
  });

  it("a one-day plan offers it on that day", () => {
    const one = generatePlan({ ...profile, days: 1 }, catalog, { seed: 1, startDate: on(2) });
    expect(canPlanNext(one, on(1))).toBe(false);
    expect(canPlanNext(one, on(2))).toBe(true);
  });
});

describe("nextWeekStart", () => {
  it("after a Monday-to-Friday week, is the next Monday: the weekend stays out", () => {
    expect(ymd(nextWeekStart(week, on(5)))).toEqual([2026, 11, 9]);
    expect(nextWeekStart(week, on(5)).getHours()).toBe(12);
  });

  it("is the day after a week that runs past a Sunday (planned before the Monday row)", () => {
    const rolling = generatePlan({ ...profile, days: 7 }, catalog, { seed: 1, startDate: on(4) });
    expect(ymd(nextWeekStart(rolling, on(9)))).toEqual([2026, 11, 11]);
  });

  it("is the day after a week that ends on Sunday", () => {
    const rest = generatePlan(profile, catalog, { seed: 1, startDate: on(4) });
    expect(ymd(nextWeekStart(rest, on(7)))).toEqual([2026, 11, 9]);
  });

  it("is today once that day has gone by", () => {
    expect(ymd(nextWeekStart(week, on(12, 21)))).toEqual([2026, 11, 12]);
  });

  it("keeps the start of a week planned ahead (it gets replaced in place)", () => {
    expect(isUpcoming(week, on(1))).toBe(true);
    expect(ymd(nextWeekStart(week, on(1)))).toEqual([2026, 11, 2]);
  });

  it("is today without a plan", () => {
    expect(ymd(nextWeekStart(null, on(3, 8)))).toEqual([2026, 11, 3]);
  });
});

describe("history", () => {
  it("archive puts the week first, replaces an older copy and keeps HISTORY_MAX", () => {
    const old = Array.from({ length: HISTORY_MAX }, (_, i) => ({ ...week, id: `old-${i}` }));
    const h = archive(old, week);
    expect(h).toHaveLength(HISTORY_MAX);
    expect(h[0]).toBe(week);
    expect(h.at(-1)!.id).toBe(`old-${HISTORY_MAX - 2}`);
    expect(archive(h, week).filter((p) => p.id === week.id)).toHaveLength(1);
  });

  it("cookedRecipeIds counts each dish once and skips leftover lunches", () => {
    expect(week.meals.some((m) => m.fromLeftovers)).toBe(true);
    const ids = cookedRecipeIds(week);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...new Set(week.meals.filter((m) => !m.fromLeftovers).map((m) => m.recipeId))]);
    expect(recentRecipeIds([week, week])).toEqual([ids, ids]);
  });
});

describe("smallPoolRepeats", () => {
  const dinners: Profile = { ...profile, meals: ["cena"], leftovers: false };
  const vegan: Profile = { ...dinners, diet: "vegano" };
  const last = generatePlan(vegan, catalog, { seed: 1, startDate: on(2) });
  const now = generatePlan(vegan, catalog, { seed: 2, startDate: on(9), recent: recentRecipeIds([last]) });

  it("says how many recipes there are when they don't make two different weeks", () => {
    expect(smallPoolRepeats(now, [last], vegan)).toEqual({ recipes: recipes.filter((r) => r.diets.includes("vegano")).length, quick: false });
  });

  it("says nothing on the first week, nor when the dishes that came back were picked by hand", () => {
    expect(smallPoolRepeats(now, [], vegan)).toBeNull();
    expect(smallPoolRepeats({ ...now, meals: now.meals.map((m) => ({ ...m, picked: true })) }, [last], vegan)).toBeNull();
  });

  it("counts what fits the time limit, when that is what leaves so few", () => {
    const celiac: Profile = { ...dinners, avoidAllergens: ["gluten"], time: "rapido" };
    const one = generatePlan(celiac, catalog, { seed: 1, startDate: on(2) });
    const back: Plan = { ...one, startDate: "2026-11-09" };
    const quick = recipes.filter((r) => !r.allergens.includes("gluten") && r.timeMinutes <= 35).length;
    expect(quick).toBeLessThan(10);
    expect(smallPoolRepeats(back, [one], celiac)).toEqual({ recipes: quick, quick: true });
    expect(smallPoolRepeats(back, [one], { ...celiac, time: "normal" })).toBeNull();
  });

  it("a week redone on its own first day doesn't count as the one before", () => {
    expect(smallPoolRepeats({ ...now, startDate: last.startDate }, [last], vegan)).toBeNull();
  });

  it("says nothing with a roomy pool, even when the same week is repeated", () => {
    const usual = generatePlan(dinners, catalog, { seed: 1, startDate: on(2) });
    expect(smallPoolRepeats({ ...usual, startDate: "2026-11-09" }, [usual], dinners)).toBeNull();
  });
});

describe("tailOf", () => {
  // Planned on Thursday 5: the new week starts Saturday 7.
  const next = generatePlan(profile, catalog, { seed: 2, startDate: on(7) });

  it("is what's left of the previous week, from today until the new one starts", () => {
    const tail = tailOf([week], next, profile, on(5))!;
    expect([...new Set(tail.meals.map((m) => m.day))]).toEqual([3, 4]);
    expect(tail.startDate).toBe(week.startDate);
  });

  it("is null once the new week has started, or without one planned ahead", () => {
    expect(tailOf([week], next, profile, on(7))).toBeNull();
    expect(tailOf([week], week, profile, on(5))).toBeNull();
    expect(tailOf([], next, profile, on(5))).toBeNull();
  });

  it("is null on the day after the old week ended (nothing left of it)", () => {
    const later = generatePlan(profile, catalog, { seed: 2, startDate: on(9) });
    expect(tailOf([week], later, profile, on(7))).toBeNull();
  });

  it("leaves out dishes the household can no longer eat", () => {
    const gluten = recipes.find((r) => r.allergens.includes("gluten") && r.diets.includes("omnivoro"))!;
    const withGluten: Plan = { ...week, meals: week.meals.map((m) => (m.day === 4 ? { ...m, recipeId: gluten.id } : m)) };
    const tail = tailOf([withGluten], next, { ...profile, avoidAllergens: ["gluten"] }, on(5))!;
    expect(tail.meals.some((m) => m.recipeId === gluten.id)).toBe(false);
  });
});

describe("planNextReminder", () => {
  it("is the evening before the last day", () => {
    const { date: d, ended } = planNextReminder(week, on(2, 9))!;
    expect([...ymd(d), d.getHours(), d.getMinutes()]).toEqual([2026, 11, 5, 20, 30]);
    expect(ended).toBe(false);
  });

  it("falls back to the morning after the week ends, then to nothing", () => {
    const { date: d, ended } = planNextReminder(week, on(5, 21))!;
    expect([...ymd(d), d.getHours()]).toEqual([2026, 11, 7, 10]);
    expect(ended).toBe(true);
    expect(planNextReminder(week, on(7, 11))).toBeNull();
  });
});
