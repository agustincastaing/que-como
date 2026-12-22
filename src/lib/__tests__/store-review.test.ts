// The App Store review: asked a while after another week is planned, not again for months, and not
// when the week was undone or the app was left.

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as StoreReview from "expo-store-review";
import { AppState } from "react-native";
import { askForReview, REVIEW_DELAY_MS, REVIEW_EVERY_MS } from "@/lib/store-review";

jest.mock("expo-store-review", () => ({ isAvailableAsync: jest.fn(), requestReview: jest.fn() }));

const available = StoreReview.isAvailableAsync as jest.Mock;
const request = StoreReview.requestReview as jest.Mock;
const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 28, 12) });
  AppState.currentState = "active";
  available.mockReset().mockResolvedValue(true);
  request.mockReset().mockResolvedValue(undefined);
  await AsyncStorage.clear();
});
afterEach(() => jest.useRealTimers());

it("asks once the week had time to settle, and not before", async () => {
  askForReview(() => true);
  await wait(REVIEW_DELAY_MS - 1);
  expect(request).not.toHaveBeenCalled();
  await wait(1);
  expect(request).toHaveBeenCalledTimes(1);
});

it("doesn't ask again until months later", async () => {
  askForReview(() => true);
  await wait(REVIEW_DELAY_MS);
  askForReview(() => true);
  await wait(REVIEW_DELAY_MS);
  expect(request).toHaveBeenCalledTimes(1);
  jest.setSystemTime(Date.now() + REVIEW_EVERY_MS);
  askForReview(() => true);
  await wait(REVIEW_DELAY_MS);
  expect(request).toHaveBeenCalledTimes(2);
});

it.each<{ when: string; undone?: boolean; left?: boolean; unavailable?: boolean }>([
  { when: "the week was undone", undone: true },
  { when: "the app was left", left: true },
  { when: "the system can't show it (TestFlight)", unavailable: true },
])("doesn't ask, nor count it as asked, when $when", async ({ undone, left, unavailable }) => {
  AppState.currentState = left ? "background" : "active";
  available.mockResolvedValue(!unavailable);
  askForReview(() => !undone);
  await wait(REVIEW_DELAY_MS);
  expect(request).not.toHaveBeenCalled();
  AppState.currentState = "active";
  available.mockResolvedValue(true);
  askForReview(() => true);
  await wait(REVIEW_DELAY_MS);
  expect(request).toHaveBeenCalledTimes(1);
});

it("a request the system rejects stays quiet", async () => {
  request.mockRejectedValue(new Error("no scene"));
  askForReview(() => true);
  await expect(wait(REVIEW_DELAY_MS)).resolves.not.toThrow();
});
