// Reminders are chosen again on every launch: when nothing changed, nothing is cancelled or scheduled, and
// what the promos said last time survives a launch where the cart didn't load.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { addDays, isoDay } from "@/lib/calendar";
import { catalog } from "@/lib/catalog";
import { notificationKind, reschedule, resetReminderSources, setAskedReminder, setBuyDay } from "@/lib/notifications";
import { generatePlan } from "@/lib/planner";
import { type BuyDay, type LogEntry, parseLog } from "@/lib/reminder-schedule";
import { STORAGE_KEYS } from "@/lib/storage";
import type { Profile } from "@/lib/types";

type Req = { identifier: string; content: { title: string; data: { kind: string } }; trigger: { date: Date } };
const mockScheduled = new Map<string, Req>();
const mockCalls = { getAll: 0, cancelAll: 0, cancel: 0, schedule: 0 };
jest.mock("expo-notifications", () => ({
  SchedulableTriggerInputTypes: { DATE: "date" },
  AndroidImportance: { DEFAULT: 3 },
  setNotificationChannelAsync: async () => {},
  getAllScheduledNotificationsAsync: async () => (mockCalls.getAll++, [...mockScheduled.values()]),
  cancelAllScheduledNotificationsAsync: async () => (mockCalls.cancelAll++, mockScheduled.clear()),
  cancelScheduledNotificationAsync: async (id: string) => (mockCalls.cancel++, mockScheduled.delete(id)),
  scheduleNotificationAsync: async (r: Req) => (mockCalls.schedule++, mockScheduled.set(r.identifier, r), r.identifier),
}));

const profile: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["almuerzo", "cena"], days: 7, leftovers: false, store: "coto" };
const start = new Date(Date.now() + 24 * 3600_000);
const week = generatePlan(profile, catalog, { seed: 1, startDate: start });
const run = (plan = week, shopped = false) => reschedule({ plan, tail: null, shopped });
const kinds = () => [...mockScheduled.values()].map((r) => r.content.data.kind);
const buy: BuyDay = { days: [addDays(isoDay(new Date()), 2)], title: "Hoy conviene comprar en Coto", body: "Te devuelven hasta $ 9.000.", store: "coto", wallet: "w", promos: ["p"] };

beforeEach(async () => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem(STORAGE_KEYS.remindersLog, "[]");
  mockScheduled.clear();
  resetReminderSources();
  Object.assign(mockCalls, { getAll: 0, cancelAll: 0, cancel: 0, schedule: 0 });
});

it("schedules a week once; relaunching with the same plan touches nothing", async () => {
  await run();
  expect(mockCalls.schedule).toBeGreaterThan(2);
  Object.assign(mockCalls, { getAll: 0, cancelAll: 0, cancel: 0, schedule: 0 });
  await run();
  expect(mockCalls).toEqual({ getAll: 1, cancelAll: 0, cancel: 0, schedule: 0 });
});

it("what an older version left scheduled goes", async () => {
  mockScheduled.set("qc-vieja", { identifier: "qc-vieja", content: { title: "Hoy: Milanesas", data: { kind: "" } }, trigger: { date: start } });
  await run();
  expect(mockScheduled.has("qc-vieja")).toBe(false);
});

it("turned on by an older version, which may have sent today's already: nothing more today", async () => {
  const today = generatePlan(profile, catalog, { seed: 1, startDate: new Date() });
  jest.useFakeTimers({ now: new Date(new Date().setHours(9, 0, 0, 0)), doNotFake: ["nextTick", "setImmediate"] });
  try {
    await AsyncStorage.removeItem(STORAGE_KEYS.remindersLog);
    setBuyDay({ status: "ready", buy: { ...buy, days: [isoDay(new Date())] } });
    await run(today);
    const onToday = () => [...mockScheduled.values()].filter((r) => isoDay(r.trigger.date) === isoDay(new Date()));
    expect(onToday()).toEqual([]);
    await AsyncStorage.setItem(STORAGE_KEYS.remindersLog, "[]");
    await run(today);
    expect(onToday()).toHaveLength(1);
  } finally {
    jest.useRealTimers();
  }
});

it("a cold start without a cart keeps the best day scheduled, unless what it was worked out for changed", async () => {
  setBuyDay({ status: "ready", buy });
  await run();
  expect(kinds()).toContain("comprar");
  // Relaunched: nothing in memory yet, then the cart that doesn't load.
  resetReminderSources();
  await run();
  expect(kinds()).toContain("comprar");
  setBuyDay({ status: "pending", key: "coto", holds: (b) => b.store === "coto" });
  await run();
  expect(kinds()).toContain("comprar");
  setBuyDay({ status: "pending", key: "carrefour", holds: (b) => b.store === "carrefour" });
  await run();
  expect(kinds()).not.toContain("comprar");
});

it("bought: the shopping one is cancelled", async () => {
  setBuyDay({ status: "ready", buy });
  await run();
  await run(week, true);
  expect(kinds()).not.toContain("comprar");
  expect(kinds()).not.toContain("lista");
});

it("the one asked for joins the others, and the log knows them all", async () => {
  setAskedReminder({ date: new Date(Date.now() + 3 * 86_400_000), title: "Mañana conviene comprar", body: "x", url: "/compras" });
  await run();
  expect(kinds()).toContain("pedido");
  const log: LogEntry[] = parseLog(await AsyncStorage.getItem(STORAGE_KEYS.remindersLog));
  expect(log.map((e) => e.kind).sort()).toEqual(kinds().sort());
});

it("a tap says what it was, also for one scheduled by an older version", () => {
  expect(notificationKind("qc-1", "/compras", "lista")).toBe("lista");
  expect(notificationKind("promo-pedido", "/compras", "pedido")).toBe("promo-pedido");
  expect(notificationKind("qc-1", "/receta/x")).toBe("meal");
  expect(notificationKind("qc-1", "/semana")).toBe("plan-next");
});
