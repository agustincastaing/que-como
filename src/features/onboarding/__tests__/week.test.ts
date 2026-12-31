// The week row: Monday to Sunday, this week or the next, and the run of days
// inside it, moved one tap at a time.

import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import { finalProfile, newDraft } from "../draft";
import { defaultRun, extraPhrase, fitRun, mondayIndex, runPhrase, runSpan, runWeek, switchWeek, tapDay, tapEffect, weekDays, weekDaysAfter } from "../week";

// Wednesday 18 of November 2026.
const WED = "2026-11-18";

it("Monday is the first day of the week", () => {
  expect(mondayIndex("2026-11-16")).toBe(0);
  expect(mondayIndex("2026-11-22")).toBe(6);
  expect(weekDays({ start: WED })).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"]);
});

it("a new week is the rest of this one, or the next one when too little is left", () => {
  expect(defaultRun(5, WED)).toEqual({ start: WED, days: 5 });
  expect(defaultRun(7, WED)).toEqual({ start: WED, days: 5 });
  expect(defaultRun(5, "2026-11-20")).toEqual({ start: "2026-11-20", days: 3 });
  expect(defaultRun(5, "2026-11-21")).toEqual({ start: "2026-11-23", days: 5 });
  expect(defaultRun(5, "2026-11-22")).toEqual({ start: "2026-11-23", days: 5 });
  expect(defaultRun(1, "2026-11-22")).toEqual({ start: "2026-11-22", days: 1 });
});

it("Monday to Friday of next week can be picked on a Wednesday", () => {
  const next = switchWeek("proxima", WED, 5);
  expect(next).toEqual({ start: "2026-11-23", days: 5 });
  expect(runWeek(next, WED)).toBe("proxima");
  expect(fitRun(next.start, next.days, WED)).toEqual(next);
  expect(switchWeek("esta", WED, 7)).toEqual({ start: WED, days: 5 });
});

it("the household's full week: a run from Monday says it, a run cut short only grows it", () => {
  expect(weekDaysAfter({ start: "2026-11-23", days: 3 }, 5)).toBe(3);
  expect(weekDaysAfter({ start: WED, days: 3 }, 5)).toBe(5);
  expect(weekDaysAfter({ start: WED, days: 5 }, 3)).toBe(5);
});

it("a tap moves the run one step from what's on screen", () => {
  const run = { start: WED, days: 5 }; // miércoles 18 a domingo 22
  // Inside or after it: the run goes up to that day ("hasta el viernes").
  expect(tapDay(run, "2026-11-20")).toEqual({ start: WED, days: 3 });
  // Either end: that day comes off.
  expect(tapDay(run, "2026-11-22")).toEqual({ start: WED, days: 4 });
  expect(tapDay(run, WED)).toEqual({ start: "2026-11-19", days: 4 });
  // Before it: the run starts there and keeps its end.
  const mon = { start: "2026-11-25", days: 3 };
  expect(tapDay(mon, "2026-11-23")).toEqual({ start: "2026-11-23", days: 5 });
  expect(tapDay(tapDay(mon, "2026-11-23"), "2026-11-29")).toEqual({ start: "2026-11-23", days: 7 });
  // A single day stays.
  expect(tapDay({ start: WED, days: 1 }, WED)).toEqual({ start: WED, days: 1 });
  expect(tapEffect(run, "2026-11-19")).toBe("hasta");
  expect(tapEffect(run, WED)).toBe("sacar");
  expect(tapEffect(mon, "2026-11-23")).toBe("desde");
});

it("a stored run that went by, runs past Sunday or is too far ahead falls back to the default", () => {
  expect(fitRun("2026-11-20", 5, WED)).toEqual(defaultRun(5, WED));
  expect(fitRun("2026-11-30", 2, WED)).toEqual(defaultRun(2, WED));
  expect(fitRun("nope", 5, WED)).toEqual(defaultRun(5, WED));
  // The default is for the household's full week, not the run's length.
  expect(fitRun(undefined, 3, "2026-11-21", 5)).toEqual({ start: "2026-11-23", days: 5 });
});

it("a run resumed once under way keeps its last day, from today", () => {
  expect(fitRun("2026-11-23", 5, "2026-11-25")).toEqual({ start: "2026-11-25", days: 3 });
  expect(fitRun("2026-11-16", 3, WED)).toEqual({ start: WED, days: 1 });
  expect(fitRun("2026-11-16", 2, WED)).toEqual(defaultRun(2, WED));
});

it("says the run the way the step and the armando read it", () => {
  expect(runPhrase({ start: WED, days: 5 }, WED)).toBe("Desde hoy, miércoles 18, hasta el domingo 22.");
  expect(runPhrase({ start: "2026-11-23", days: 5 }, WED)).toBe("Del lunes 23 al viernes 27.");
  expect(runPhrase({ start: WED, days: 1 }, WED)).toBe("Solo hoy.");
  expect(runPhrase({ start: "2026-11-23", days: 1 }, WED)).toBe("Solo el lunes 23.");
  // A week already under way (editing) reads as dates.
  expect(runPhrase({ start: WED, days: 3 }, WED, true)).toBe("Del miércoles 18 al viernes 20.");
  expect(runSpan({ start: WED, days: 5 }, WED)).toBe("de hoy al domingo 22");
  expect(runSpan({ start: "2026-11-23", days: 5 }, WED)).toBe("del lunes 23 al viernes 27");
  expect(runSpan({ start: "2026-11-19", days: 1 }, WED)).toBe("para mañana");
});

it("says how many times they cook as the planner plans it", () => {
  const profile = finalProfile({ ...newDraft(), meals: ["almuerzo", "cena"], leftovers: true, budgetTouched: true, budgetWeekly: 150_000, storeTouched: true });
  for (const days of [2, 5, 7]) {
    const plan = generatePlan({ ...profile, days }, catalog, { seed: 1, startDate: new Date(2026, 10, 16, 12) });
    expect(extraPhrase(days)).toContain(`cocinás ${plan.meals.filter((m) => !m.fromLeftovers).length} veces en vez de ${plan.meals.length}:`);
  }
  // One day saves nothing.
  expect(extraPhrase(1)).not.toMatch(/\d/);
});
