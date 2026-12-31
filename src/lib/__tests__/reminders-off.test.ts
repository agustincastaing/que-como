// Turning the meal reminders off keeps the one-off promo reminder the person asked for.

const mockCancelAll = jest.fn(async () => {});
const mockSchedule = jest.fn(async (_req: { identifier: string; content: { title: string } }) => "id");
jest.mock("expo-notifications", () => ({
  cancelAllScheduledNotificationsAsync: () => mockCancelAll(),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  scheduleNotificationAsync: (req: { identifier: string; content: { title: string } }) => mockSchedule(req),
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => {}),
  SchedulableTriggerInputTypes: { DATE: "date" },
  AndroidImportance: { DEFAULT: 3 },
  IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 },
}));

import AsyncStorage from "@react-native-async-storage/async-storage";
import { disableReminders, enableReminders, scheduleOneOff } from "@/lib/notifications";
import { type LogEntry, parseLog } from "@/lib/reminder-schedule";
import { STORAGE_KEYS } from "@/lib/storage";

const spec = { date: new Date(Date.now() + 2 * 86_400_000), title: "Mañana conviene comprar en Día", body: "x", url: "/compras" };

beforeEach(() => {
  mockCancelAll.mockClear();
  mockSchedule.mockClear();
});

it("keeps the reminder asked for with «Recordámelo» when meal reminders go off", async () => {
  await scheduleOneOff(spec);
  mockSchedule.mockClear();
  await disableReminders();
  expect(mockCancelAll).toHaveBeenCalled();
  expect(mockSchedule).toHaveBeenCalledWith(expect.objectContaining({ identifier: "promo-pedido", content: expect.objectContaining({ title: spec.title }) }));
});

it("«Borrar mis datos» cancels it too", async () => {
  await scheduleOneOff(spec);
  mockSchedule.mockClear();
  await disableReminders({ keepAsked: false });
  expect(mockCancelAll).toHaveBeenCalled();
  expect(mockSchedule).not.toHaveBeenCalled();
});

it("off and on again, what already went out today still counts", async () => {
  const gone: LogEntry = { kind: "lista", at: Date.now() - 60_000, week: "2027-01-04" };
  await AsyncStorage.setItem(STORAGE_KEYS.remindersLog, JSON.stringify([gone, { ...gone, at: Date.now() + 86_400_000 }]));
  await disableReminders({ keepAsked: false });
  await enableReminders();
  expect(parseLog(await AsyncStorage.getItem(STORAGE_KEYS.remindersLog))).toEqual([gone]);
});
