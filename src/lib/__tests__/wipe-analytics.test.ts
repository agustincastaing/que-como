// «Borrar mis datos» and the activation funnel: the new anonymous id opens it right away with a
// first-open App Opened, before the onboarding that follows in the same session.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { initAnalytics, resetAnalyticsForTests } from "@/lib/analytics/client";
import { wipeAll } from "@/lib/wipe";

jest.mock("@/lib/notifications", () => ({ disableReminders: async () => {}, resetReminderSources: () => {} }));
jest.mock("@/theme", () => ({ setAppearance: async () => {} }));
const mockTrack = jest.fn();
jest.mock("@/lib/analytics", () => ({ ...jest.requireActual("@/lib/analytics"), track: (...args: unknown[]) => mockTrack(...args) }));

beforeEach(async () => {
  await AsyncStorage.clear();
  mockTrack.mockClear();
  (globalThis as { fetch: unknown }).fetch = jest.fn(() => Promise.resolve({ status: 200, text: () => Promise.resolve('{"status":1}') }));
  resetAnalyticsForTests({ token: "tok", apiHost: "https://mp.test", send: true, log: false });
  await initAnalytics();
});

it("Data Wiped first, then App Opened {source: reset, is_first_open: true} for the new id", async () => {
  await wipeAll("vos");
  const names = mockTrack.mock.calls.map(([n]) => n);
  expect(names[0]).toBe("Data Wiped");
  expect(mockTrack).toHaveBeenLastCalledWith("App Opened", { is_first_open: true, source: "reset", has_plan: false });
});
