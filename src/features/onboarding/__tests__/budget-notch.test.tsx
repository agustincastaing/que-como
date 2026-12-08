// The budget slider ticks once per new step under the finger: not for a value reported twice,
// not while the thumb is pushed past either end, and not at release.

import { act } from "react";
import { createRoot } from "test-renderer";
import * as Haptics from "expo-haptics";
import { newDraft } from "@/features/onboarding/draft";
import { crossesNotch } from "@/features/onboarding/notch";

jest.mock("expo-haptics", () => ({ selectionAsync: jest.fn(() => Promise.resolve()), impactAsync: jest.fn(() => Promise.resolve()), notificationAsync: jest.fn(() => Promise.resolve()), ImpactFeedbackStyle: { Light: "light", Medium: "medium" }, NotificationFeedbackType: {} }));
jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
const mockSlider: { current: Record<string, (v?: number) => void> & { minimumValue?: number; maximumValue?: number; step?: number; value?: number } } = { current: {} };
jest.mock("@react-native-community/slider", () => (props: never) => {
  mockSlider.current = props;
  return null;
});

const { PresupuestoStep } = require("@/features/onboarding/steps/PresupuestoStep");

it("a notch is a new value inside the scale", () => {
  expect(crossesNotch(10, 10, 0, 20)).toBe(false);
  expect(crossesNotch(10, 11, 0, 20)).toBe(true);
  // Pushed past the end: the slider reports the end again, or beyond it.
  expect(crossesNotch(20, 20, 0, 20)).toBe(false);
  expect(crossesNotch(20, 23, 0, 20)).toBe(false);
  expect(crossesNotch(0, -5, 0, 20)).toBe(false);
});

it("ticks once per step crossed while dragging", async () => {
  const root = createRoot();
  // The draft never re-renders here (set is a stub): the step must count from what last ticked.
  await act(async () => root.render(<PresupuestoStep d={newDraft()} set={() => {}} today="2026-11-14" now={Date.now()} />));
  const { minimumValue: min = 0, maximumValue: max = 0, step = 0, value = 0 } = mockSlider.current;
  expect(max).toBeGreaterThan(min + 3 * step);
  const light = () => (Haptics.impactAsync as jest.Mock).mock.calls.filter(([k]) => k === "light").length;
  // A calm drag: each report is 100 ms after the last, slower than the notch cap.
  let clock = 1_000_000;
  const now = jest.spyOn(Date, "now").mockImplementation(() => (clock += 100));

  const drag = [value, value, value + step, value + step, value + 2 * step, value + step];
  act(() => drag.forEach((v) => mockSlider.current.onValueChange(v)));
  expect(light()).toBe(3);
  act(() => mockSlider.current.onSlidingComplete());
  expect(light()).toBe(3);

  // To the top and past it: one notch for arriving, none while it stays clamped.
  act(() => [max - step, max, max, max].forEach((v) => mockSlider.current.onValueChange(v)));
  expect(light()).toBe(5);
  expect(Haptics.selectionAsync).not.toHaveBeenCalled();

  // A fast drag (a step every 10 ms): the hand gets a notch per 45 ms at most, never a buzz (9 steps in 90 ms: one).
  now.mockImplementation(() => (clock += 10));
  act(() => [1, 2, 3, 4, 5, 6, 7, 8, 9].forEach((n) => mockSlider.current.onValueChange(max - n * step)));
  expect(light()).toBe(5 + 1);
  now.mockRestore();
  await act(async () => root.unmount());
});
