// What the reminders schedule around the end of a week: "Planeá la que viene"
// relative to the plan (not a fixed Sunday) and the days left of the previous
// week while the next one waits to start.

import { catalog } from "@/lib/catalog";
import { allRemindersFor } from "@/lib/notifications";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";
import { tailOf } from "@/lib/weeks";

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
const on = (day: number, h = 12) => new Date(2026, 10, day, h);
// Monday 2 to Friday 6.
const week = generatePlan(profile, catalog, { seed: 1, startDate: on(2) });

it("nudges to plan the next week the evening before the last day, opening the week", () => {
  const nudges = allRemindersFor(week, null, on(2, 9)).filter((r) => r.url === "/semana");
  expect(nudges).toHaveLength(1);
  expect(nudges[0].date).toEqual(new Date(2026, 10, 5, 20, 30));
  expect(nudges[0].title).toBe("Planeá la semana que viene");
});

it("keeps the dinners left of the previous week once the next one is planned ahead", () => {
  const next = generatePlan(profile, catalog, { seed: 2, startDate: on(7) });
  const tail = tailOf([week], next, profile, on(5, 9));
  const specs = allRemindersFor(next, tail, on(5, 9));
  const dinners = specs.filter((r) => r.title.startsWith("Hoy:"));
  // Thursday 5 and Friday 6 from the old week (no slot in the URL), then the five of the new one.
  expect(dinners.map((r) => r.date.getDate())).toEqual([5, 6, 7, 8, 9, 10, 11]);
  expect(dinners.slice(0, 2).every((r) => !r.url.includes("?"))).toBe(true);
  // The nudge follows the new week's end (Wednesday 11 → evening of Tuesday 10).
  expect(specs.filter((r) => r.url === "/semana").map((r) => r.date)).toEqual([new Date(2026, 10, 10, 20, 30)]);
});
