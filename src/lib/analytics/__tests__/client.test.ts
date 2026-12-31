// The Mixpanel client over HTTP: the queue, its batches and persistence, what
// is retried and what dropped, the opt-out, the identity a wipe rotates, and
// that nothing leaves without a token or in development. `fetch` is mocked;
// client-http.test.ts sends to a real local server.

import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  analyticsAppStateChanged,
  BATCH_MAX,
  canSend,
  FLUSH_AT,
  FLUSH_MS,
  flushAnalytics,
  initAnalytics,
  isAnalyticsEnabled,
  isAnalyticsSending,
  MAX_EVENT_AGE_MS,
  QUEUE_MAX,
  queuedForTests,
  resetAnalyticsForTests,
  resetAnalyticsIdentity,
  SESSION_GAP_MS,
  setAnalyticsEnabled,
  readAnalyticsEnabled,
  setUserProps,
  takeFirstOpen,
  trackRaw,
} from "../client";
import { track } from "../index";
import { STORAGE_KEYS, SURVIVES_WIPE } from "@/lib/storage";

const HOST = "https://mp.test";
const fetchMock = jest.fn();

type Body = { event?: string; properties?: Record<string, unknown>; $token?: string; $distinct_id?: string; $set?: object; $set_once?: object }[];
const calls = () => fetchMock.mock.calls.map(([url, init]: [string, RequestInit]) => ({ url, body: JSON.parse(init.body as string) as Body }));
const trackCalls = () => calls().filter((c) => c.url.startsWith(`${HOST}/track`));
const sentEvents = () => trackCalls().flatMap((c) => c.body);

function respond(status: number, body = '{"status":1,"error":null}') {
  return Promise.resolve({ status, text: () => Promise.resolve(body) });
}

/** Let promises (AsyncStorage, fetch) settle. */
async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date("2026-11-19T12:00:00-03:00") });
  await AsyncStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => respond(200));
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  resetAnalyticsForTests({ token: "tok", apiHost: HOST, send: true, log: false });
});
afterEach(() => jest.useRealTimers());

it("only installs on the production channel may send: TestFlight (preview) and local builds stay out of the numbers", () => {
  expect(canSend({ token: "tok", dev: false, channel: "production" })).toBe(true);
  expect(canSend({ token: "tok", dev: false, channel: "preview" })).toBe(false);
  expect(canSend({ token: "tok", dev: false, channel: null })).toBe(false);
  expect(canSend({ token: "tok", dev: true, channel: "production" })).toBe(false);
  expect(canSend({ token: null, dev: false, channel: "production" })).toBe(false);
});

it("sends nothing without a token, nor in development", async () => {
  for (const config of [{ token: null, send: false }, { token: "tok", send: false }]) {
    resetAnalyticsForTests({ ...config, apiHost: HOST, log: false });
    await initAnalytics();
    for (let i = 0; i < FLUSH_AT + 5; i++) trackRaw("Recipe Viewed", { recipe_id: "x" });
    await flushAnalytics();
    await jest.advanceTimersByTimeAsync(FLUSH_MS * 2);
    expect(queuedForTests()).toHaveLength(0);
    expect(isAnalyticsSending()).toBe(false);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it("without a token no identity is made nor saved: the first launch that can send is the first open", async () => {
  resetAnalyticsForTests({ token: null, apiHost: HOST, send: false, log: false });
  await initAnalytics(() => ({ usedBefore: false, weeks: 0 }));
  expect(takeFirstOpen()).toBe(false);
  expect(await AsyncStorage.getItem("que-como:analytics")).toBeNull();

  // The OTA with the token arrives; the person had only opened the app.
  resetAnalyticsForTests({ token: "tok", apiHost: HOST, send: true, log: false });
  await initAnalytics(() => ({ usedBefore: false, weeks: 0 }));
  expect(isAnalyticsSending()).toBe(true);
  expect(takeFirstOpen()).toBe(true);
  expect(takeFirstOpen()).toBe(false);
  expect(await AsyncStorage.getItem("que-como:analytics")).not.toBeNull();
});

it("keeps events tracked before init and sends them with the id, the token and Mixpanel's own fields", async () => {
  trackRaw("App Opened", { is_first_open: true, source: "cold", has_plan: false });
  expect(fetchMock).not.toHaveBeenCalled();
  const { isFirstOpen } = await initAnalytics(() => ({ usedBefore: false, weeks: 0 }));
  expect(isFirstOpen).toBe(true);
  await flushAnalytics();

  const [ev] = sentEvents();
  // ip=0: no geolocation.
  expect(trackCalls()[0].url).toBe(`${HOST}/track?ip=0&verbose=1`);
  expect(ev.event).toBe("App Opened");
  const p = ev.properties!;
  expect(p).toMatchObject({ token: "tok", is_first_open: true, source: "cold", days_since_first_open: 0, weeks_planned: 0 });
  expect(p.distinct_id).toEqual(expect.any(String));
  // distinct_id alone: the same one the /engage profile uses.
  expect(p).not.toHaveProperty("$device_id");
  expect(p.time).toBe(Date.now());
  expect(String(p.$insert_id).length).toBeLessThanOrEqual(36);
  // The new person's first_seen, once.
  const engage = calls().find((c) => c.url.startsWith(`${HOST}/engage`))!;
  expect(engage.url).toBe(`${HOST}/engage?ip=0&verbose=1`);
  expect(engage.body[0]).toEqual({ $token: "tok", $distinct_id: p.distinct_id, $set_once: { first_seen: new Date(Date.now()).toISOString() } });
});

it("a phone that had the app before is not a first open, and keeps its age and its weeks", async () => {
  const oldest = Date.now() - 10 * 86_400_000;
  const { isFirstOpen } = await initAnalytics(() => ({ usedBefore: true, oldestWeekAt: oldest, weeks: 3 }));
  expect(isFirstOpen).toBe(false);
  trackRaw("Recipe Viewed", { recipe_id: "x" });
  await flushAnalytics();
  expect(sentEvents()[0].properties).toMatchObject({ days_since_first_open: 10, weeks_planned: 3 });
});

it("sends in batches of at most BATCH_MAX, as soon as FLUSH_AT are waiting, else after FLUSH_MS", async () => {
  await initAnalytics();
  await flushAnalytics();
  fetchMock.mockClear();

  for (let i = 0; i < FLUSH_AT - 1; i++) trackRaw("Recipe Viewed", { recipe_id: `r${i}` });
  await settle();
  expect(fetchMock).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(FLUSH_MS);
  expect(sentEvents()).toHaveLength(FLUSH_AT - 1);

  fetchMock.mockClear();
  for (let i = 0; i < FLUSH_AT; i++) trackRaw("Recipe Viewed", { recipe_id: `r${i}` });
  await settle();
  expect(sentEvents()).toHaveLength(FLUSH_AT);

  fetchMock.mockClear();
  // While the first batch is out, the rest piles up: each request takes at most BATCH_MAX.
  fetchMock.mockImplementation(() => new Promise((r) => setTimeout(() => r(respond(200)), 10)));
  for (let i = 0; i < 2 * BATCH_MAX + 20; i++) trackRaw("Recipe Viewed", { recipe_id: `r${i}` });
  const done = flushAnalytics();
  await jest.advanceTimersByTimeAsync(100);
  await done;
  const sizes = trackCalls().map((c) => c.body.length);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(BATCH_MAX);
  expect(sizes.reduce((a, b) => a + b, 0)).toBe(2 * BATCH_MAX + 20);
  expect(queuedForTests()).toHaveLength(0);
});

it("persists the queue, and a later launch sends it", async () => {
  fetchMock.mockImplementation(() => Promise.reject(new TypeError("Network request failed")));
  await initAnalytics();
  trackRaw("Recipe Cooked", { recipe_id: "x", steps: 4 });
  await jest.advanceTimersByTimeAsync(1500);
  const saved = JSON.parse((await AsyncStorage.getItem("que-como:analytics:queue"))!);
  expect(saved.some((i: { event?: string }) => i.event === "Recipe Cooked")).toBe(true);
  const id = JSON.parse((await AsyncStorage.getItem("que-como:analytics"))!).id;

  // Next launch, online.
  resetAnalyticsForTests({ token: "tok", apiHost: HOST, send: true, log: false });
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => respond(200));
  await initAnalytics();
  await flushAnalytics();
  const cooked = sentEvents().find((e) => e.event === "Recipe Cooked")!;
  expect(cooked.properties!.distinct_id).toBe(id);
  await jest.advanceTimersByTimeAsync(1500);
  expect(await AsyncStorage.getItem("que-como:analytics:queue")).toBeNull();
});

it("retries network errors, 5xx and 429 with backoff; drops other 4xx and batches Mixpanel calls invalid", async () => {
  await initAnalytics();
  await flushAnalytics();

  for (const failure of [() => Promise.reject(new TypeError("offline")), () => respond(503), () => respond(429)]) {
    fetchMock.mockReset();
    fetchMock.mockImplementationOnce(failure).mockImplementation(() => respond(200));
    trackRaw("Week Rebuilt");
    await flushAnalytics();
    expect(queuedForTests()).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(FLUSH_MS);
    expect(queuedForTests()).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }

  for (const failure of [() => respond(400), () => respond(413), () => respond(200, '{"status":0,"error":"bad"}'), () => respond(200, "0")]) {
    fetchMock.mockReset();
    fetchMock.mockImplementation(failure);
    trackRaw("Week Rebuilt");
    await flushAnalytics();
    expect(queuedForTests()).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }
});

it("holds at most QUEUE_MAX events, dropping the oldest", async () => {
  fetchMock.mockImplementation(() => Promise.reject(new TypeError("offline")));
  await initAnalytics();
  for (let i = 0; i < QUEUE_MAX + 10; i++) trackRaw("Recipe Viewed", { recipe_id: `r${i}` });
  const q = queuedForTests();
  expect(q).toHaveLength(QUEUE_MAX);
  expect(q[q.length - 1]).toMatchObject({ properties: { recipe_id: `r${QUEUE_MAX + 9}` } });
  expect(q.some((i) => i.kind === "track" && i.properties.recipe_id === "r0")).toBe(false);
});

it("turned off in Vos: drops the queue, sends nothing, and the choice survives a wipe of que-como:*", async () => {
  fetchMock.mockImplementation(() => Promise.reject(new TypeError("offline")));
  await initAnalytics();
  trackRaw("Recipe Viewed", { recipe_id: "x" });
  setAnalyticsEnabled(false);
  expect(queuedForTests()).toHaveLength(0);
  trackRaw("Recipe Viewed", { recipe_id: "y" });
  setUserProps({ adults: 2 });
  expect(queuedForTests()).toHaveLength(0);
  await settle();
  expect(await AsyncStorage.getItem(SURVIVES_WIPE.analyticsOptOut)).toBe("1");
  expect(SURVIVES_WIPE.analyticsOptOut.startsWith("que-como:")).toBe(false);

  // «Borrar mis datos» removes every que-como:* key; the next launch reads the choice.
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith("que-como:"));
  await AsyncStorage.multiRemove(keys);
  resetAnalyticsForTests({ token: "tok", apiHost: HOST, send: true, log: false });
  trackRaw("App Opened", { is_first_open: false, source: "cold", has_plan: false });
  await initAnalytics();
  expect(isAnalyticsEnabled()).toBe(false);
  expect(queuedForTests()).toHaveLength(0);
  await jest.advanceTimersByTimeAsync(FLUSH_MS * 2);
  expect(fetchMock).not.toHaveBeenCalled();

  setAnalyticsEnabled(true);
  await settle();
  expect(await AsyncStorage.getItem(SURVIVES_WIPE.analyticsOptOut)).toBeNull();
});

it("drops events too old for /track instead of getting their whole batch rejected", async () => {
  fetchMock.mockImplementation(() => Promise.reject(new TypeError("offline")));
  await initAnalytics();
  trackRaw("Recipe Viewed", { recipe_id: "old" });
  // Offline for five days (the phone in a drawer): then one more event, and the network is back.
  jest.setSystemTime(Date.now() + MAX_EVENT_AGE_MS + 1);
  trackRaw("Recipe Viewed", { recipe_id: "new" });
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => respond(200));
  await flushAnalytics();
  expect(sentEvents().filter((e) => e.event === "Recipe Viewed").map((e) => e.properties!.recipe_id)).toEqual(["new"]);
  expect(queuedForTests()).toHaveLength(0);
});

it("the events the KPIs hang on leave at once, without waiting for the batch", async () => {
  await initAnalytics();
  await flushAnalytics();
  for (const send of [
    () => track("Cart Sent To Store", { store: "dia", method: "vtex_link", lines: 3, added: 3, failed: 0, total: 1000, first_for_plan: true }),
    () => track("Handoff Tapped", { store: "dia", outcome: "proceeded" }),
    () => track("PMF Survey Answered", { answer: "muy" }),
    () => track("Data Wiped", { source: "vos" }),
  ]) {
    fetchMock.mockClear();
    send();
    await settle();
    expect(sentEvents()).toHaveLength(1);
  }
  // Any other waits for the batch.
  fetchMock.mockClear();
  track("Week Rebuilt", { plan_id: "p", recipes: [] });
  await settle();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("coming back to the app sends what waited", async () => {
  await initAnalytics();
  await flushAnalytics();
  fetchMock.mockClear();
  trackRaw("Recipe Viewed", { recipe_id: "x" });
  analyticsAppStateChanged("active");
  await settle();
  expect(sentEvents()).toHaveLength(1);
});

it("after a wipe the next App Opened is a first open, even across a reload", async () => {
  await initAnalytics(() => ({ usedBefore: true, weeks: 2 }));
  expect(takeFirstOpen()).toBe(false);
  await resetAnalyticsIdentity();
  // The error screen reloads the app: a new client reads the saved identity.
  resetAnalyticsForTests({ token: "tok", apiHost: HOST, send: true, log: false });
  await initAnalytics(() => ({ usedBefore: true, weeks: 2 }));
  expect(takeFirstOpen()).toBe(true);
  expect(takeFirstOpen()).toBe(false);
});

it("readAnalyticsEnabled reads the saved choice without starting analytics", async () => {
  expect(await readAnalyticsEnabled()).toBe(true);
  await AsyncStorage.setItem(SURVIVES_WIPE.analyticsOptOut, "1");
  expect(await readAnalyticsEnabled()).toBe(false);
  expect(queuedForTests()).toHaveLength(0);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("a reset rotates the id: what was queued keeps the old one, what comes after has the new one", async () => {
  fetchMock.mockImplementation(() => Promise.reject(new TypeError("offline")));
  await initAnalytics();
  trackRaw("Data Wiped", { source: "vos" });
  const oldId = (queuedForTests().find((i) => i.kind === "track" && i.event === "Data Wiped") as { properties: { distinct_id: string } }).properties.distinct_id;
  await resetAnalyticsIdentity();
  trackRaw("Welcome Viewed");
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => respond(200));
  await flushAnalytics();
  const wiped = sentEvents().find((e) => e.event === "Data Wiped")!;
  const welcome = sentEvents().find((e) => e.event === "Welcome Viewed")!;
  expect(wiped.properties!.distinct_id).toBe(oldId);
  expect(welcome.properties!.distinct_id).not.toBe(oldId);
  expect(welcome.properties!.days_since_first_open).toBe(0);
  expect(JSON.parse((await AsyncStorage.getItem("que-como:analytics"))!).id).toBe(welcome.properties!.distinct_id);
});

it("flushes when the app goes to the background, and a return after 30 minutes is a new visit", async () => {
  await initAnalytics();
  await flushAnalytics();
  fetchMock.mockClear();
  trackRaw("Recipe Viewed", { recipe_id: "x" });
  expect(analyticsAppStateChanged("inactive")).toBe(false);
  await settle();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(analyticsAppStateChanged("background", 0)).toBe(false);
  await settle();
  expect(sentEvents()).toHaveLength(1);

  expect(analyticsAppStateChanged("active", SESSION_GAP_MS - 1)).toBe(false);
  analyticsAppStateChanged("background", 1000);
  expect(analyticsAppStateChanged("active", 1000 + SESSION_GAP_MS)).toBe(true);
  // Only once per return.
  expect(analyticsAppStateChanged("active", 1000 + SESSION_GAP_MS * 2)).toBe(false);
});

it("never throws, even when fetch and storage do", async () => {
  fetchMock.mockImplementation(() => {
    throw new Error("boom");
  });
  jest.spyOn(AsyncStorage, "multiGet").mockRejectedValueOnce(new Error("disk"));
  await expect(initAnalytics()).resolves.toEqual({ isFirstOpen: false });
  expect(() => trackRaw("Recipe Viewed", { recipe_id: "x" })).not.toThrow();
  await expect(flushAnalytics()).resolves.toBeUndefined();
});

it("an urgent event is on disk at once, not a second later: iOS can kill the app while it is in the store's site", async () => {
  await initAnalytics();
  await settle();
  // Offline: nothing leaves, so only the disk copy can save it.
  fetchMock.mockImplementation(() => Promise.reject(new Error("offline")));
  track("Cart Sent To Store", { store: "jumbo", method: "vtex_link", lines: 3, added: 3, failed: 0, total: 1000, first_for_plan: true });
  await settle();
  const saved = await AsyncStorage.getItem(STORAGE_KEYS.analyticsQueue);
  expect(saved).toContain("Cart Sent To Store");
});
