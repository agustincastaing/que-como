// The steam over the pot loops forever while it's on screen; a screen left under another in the
// stack (Welcome under the onboarding) or Reduce Motion stops it.

import { act } from "react";
import { createRoot } from "test-renderer";
import { Doodle } from "@/components/ui/Doodle";

let mockFocused = true;
let mockReduced = false;
jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => {
  const base = require("../../../../jest/reanimated-mock");
  const withRepeat = jest.fn((v: unknown) => v);
  return new Proxy(base, { get: (t, k) => (k === "withRepeat" ? withRepeat : k === "useReducedMotion" ? () => mockReduced : t[k]) });
});
jest.mock("expo-router", () => ({ useIsFocused: () => mockFocused }));

const loops = async () => {
  const { withRepeat } = require("react-native-reanimated");
  withRepeat.mockClear();
  const root = createRoot();
  await act(async () => root.render(<Doodle name="olla" size={88} draw />));
  const n = withRepeat.mock.calls.length;
  await act(async () => root.unmount());
  return n;
};

it("breathes on screen, and stops off screen or with Reduce Motion", async () => {
  const on = await loops();
  mockFocused = false;
  const off = await loops();
  mockFocused = true;
  mockReduced = true;
  const reduced = await loops();
  expect(on).toBe(3);
  expect(off).toBe(0);
  expect(reduced).toBe(0);
});
