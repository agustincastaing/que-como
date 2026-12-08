// The PMF card never shows while nothing can be sent (no token, development, or
// the Vos switch off): the answer would be stored for good and the event lost.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import { Text } from "react-native";
import { createRoot } from "test-renderer";
import { countWeekPlanned, initAnalytics, resetAnalyticsForTests, setAnalyticsEnabled } from "@/lib/analytics/client";
import { resetPmfSurvey, usePmfEligible } from "@/lib/pmf-survey";

function Probe() {
  return <Text>{usePmfEligible() ? "ask" : "no"}</Text>;
}

async function eligible() {
  const root = createRoot();
  await act(async () => root.render(<Probe />));
  await act(async () => {});
  const out = JSON.stringify(root.container.toJSON());
  await act(async () => root.unmount());
  return out.includes('"ask"');
}

/** Two weeks planned on this phone: a real week, as far as the question goes. */
async function twoWeeks() {
  await initAnalytics();
  countWeekPlanned();
  countWeekPlanned();
}

beforeEach(async () => {
  await AsyncStorage.clear();
  resetPmfSurvey();
  (globalThis as { fetch: unknown }).fetch = jest.fn(() => Promise.resolve({ status: 200, text: () => Promise.resolve("1") }));
});
afterAll(() => resetAnalyticsForTests());

it("asks when events can leave", async () => {
  resetAnalyticsForTests({ token: "tok", apiHost: "https://mp.test", send: true, log: false });
  await twoWeeks();
  expect(await eligible()).toBe(true);
});

it("never without a token (or in development), even after two weeks", async () => {
  resetAnalyticsForTests({ token: null, apiHost: "https://mp.test", send: false, log: false });
  await twoWeeks();
  expect(await eligible()).toBe(false);
});

it("never with the Vos switch off", async () => {
  resetAnalyticsForTests({ token: "tok", apiHost: "https://mp.test", send: true, log: false });
  await twoWeeks();
  setAnalyticsEnabled(false);
  expect(await eligible()).toBe(false);
});
