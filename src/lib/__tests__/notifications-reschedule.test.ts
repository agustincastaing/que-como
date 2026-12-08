// Reminders are rescheduled on every launch: when nothing changed, nothing is cancelled or scheduled.

import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";

const mockScheduled = new Map<string, unknown>();
const mockCalls = { getAll: 0, cancelAll: 0, cancel: 0, schedule: 0 };
jest.mock("expo-notifications", () => ({
  SchedulableTriggerInputTypes: { DATE: "date" },
  AndroidImportance: { DEFAULT: 3 },
  setNotificationChannelAsync: async () => {},
  getAllScheduledNotificationsAsync: async () => (mockCalls.getAll++, [...mockScheduled].map(([identifier, r]) => ({ identifier, ...(r as object) }))),
  cancelAllScheduledNotificationsAsync: async () => (mockCalls.cancelAll++, mockScheduled.clear()),
  cancelScheduledNotificationAsync: async (id: string) => (mockCalls.cancel++, mockScheduled.delete(id)),
  scheduleNotificationAsync: async (r: { identifier: string }) => (mockCalls.schedule++, mockScheduled.set(r.identifier, r), r.identifier),
}));

const profile: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["almuerzo", "cena"], days: 7, leftovers: false, store: "coto" };

it("schedules a week once; relaunching with the same plan touches nothing; a new plan swaps only what changed", async () => {
  const { reschedule } = require("@/lib/notifications");
  const reset = () => Object.assign(mockCalls, { getAll: 0, cancelAll: 0, cancel: 0, schedule: 0 });
  const start = new Date(Date.now() + 24 * 3600_000);
  const week = generatePlan(profile, catalog, { seed: 1, startDate: start });
  await reschedule(week, null);
  const first = { ...mockCalls };
  expect(first.schedule).toBeGreaterThan(5);
  reset();
  await reschedule(week, null);
  expect(mockCalls).toEqual({ getAll: 1, cancelAll: 0, cancel: 0, schedule: 0 });
  reset();
  const other = generatePlan(profile, catalog, { seed: 2, startDate: start });
  await reschedule(other, null);
  expect(mockCalls.cancel + mockCalls.schedule).toBeGreaterThan(0);
  expect(mockScheduled.size).toBe(first.schedule);
});
