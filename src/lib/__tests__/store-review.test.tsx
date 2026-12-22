// The App Store review: asked a while after another week arrives, with Semana in front; anything the person does first drops it, and it isn't asked again for months.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import * as StoreReview from "expo-store-review";
import { AppState, type AppStateStatus } from "react-native";
import { createRoot } from "test-renderer";
import { dropReview, REVIEW_DELAY_MS, REVIEW_EVERY_MS, useReviewAsk, wantReview } from "@/lib/store-review";

jest.mock("expo-store-review", () => ({ isAvailableAsync: jest.fn(), requestReview: jest.fn() }));
const available = jest.mocked(StoreReview.isAvailableAsync);
const request = jest.mocked(StoreReview.requestReview);

function Week({ id, focused }: { id: string; focused: boolean }) {
  useReviewAsk(id, focused);
  return null;
}
let root: ReturnType<typeof createRoot>;
let changeApp: (s: AppStateStatus) => void;
const show = (id: string, focused = true) => act(async () => root.render(<Week id={id} focused={focused} />));
const plan = (id: string) => act(async () => wantReview(id));
const wait = (ms = REVIEW_DELAY_MS) => act(async () => jest.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 28, 12), doNotFake: ["nextTick", "setImmediate"] });
  jest.spyOn(AppState, "addEventListener").mockImplementation((_, f) => {
    changeApp = f as typeof changeApp;
    return { remove: jest.fn() };
  });
  available.mockReset().mockResolvedValue(true);
  request.mockReset().mockResolvedValue(undefined);
  await AsyncStorage.clear();
  root = createRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it("asks once the new week had time to settle, and only once", async () => {
  await show("a");
  await plan("a");
  await wait(REVIEW_DELAY_MS - 1);
  expect(request).not.toHaveBeenCalled();
  await wait(1);
  await wait();
  expect(request).toHaveBeenCalledTimes(1);
});

it("a week nobody just planned asks nothing", async () => {
  await show("a");
  await wait();
  expect(request).not.toHaveBeenCalled();
});

it("planned from Vos, it waits for Semana to come up", async () => {
  await show("a", false);
  await plan("a");
  await wait();
  expect(request).not.toHaveBeenCalled();
  await show("a");
  await wait();
  expect(request).toHaveBeenCalledTimes(1);
});

it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
  ["opened a dish or went to another tab", () => show("a", false), () => show("a")],
  ["opened a sheet", () => act(async () => dropReview()), () => show("a")],
  ["left the app", () => act(async () => changeApp("background")), () => act(async () => changeApp("active"))],
  ["undid the week", () => show("before"), () => show("before")],
])("drops it for good when they %s first", async (_, away, back) => {
  await show("a");
  await plan("a");
  await wait(3000);
  await away();
  await wait();
  await back();
  await wait();
  expect(request).not.toHaveBeenCalled();
});

it("doesn't ask again until months later", async () => {
  await show("a");
  await plan("a");
  await wait();
  await show("b");
  await plan("b");
  await wait();
  expect(request).toHaveBeenCalledTimes(1);
  jest.setSystemTime(Date.now() + REVIEW_EVERY_MS);
  await show("c");
  await plan("c");
  await wait();
  expect(request).toHaveBeenCalledTimes(2);
});

it("where the system can't show it (TestFlight), it doesn't count as asked", async () => {
  available.mockResolvedValueOnce(false);
  await show("a");
  await plan("a");
  await wait();
  expect(request).not.toHaveBeenCalled();
  await show("b");
  await plan("b");
  await wait();
  expect(request).toHaveBeenCalledTimes(1);
});
