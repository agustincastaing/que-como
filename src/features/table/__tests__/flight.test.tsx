// Where a plate lands: the photo's place is asked again until it settles, and each photo shows as its own plate arrives.

import { act, useLayoutEffect } from "react";
import { createRoot } from "test-renderer";
import { endFlight, startFlight, useFlight, useLanding } from "../flight";
import { FlightLayer } from "../Flight";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("@/components/ui/haptics", () => ({ tapHaptic: jest.fn(), softHaptic: jest.fn(), landHaptic: jest.fn(), notifyHaptic: jest.fn() }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props: object) => <View {...props} /> };
});
jest.mock("expo-router", () => ({ useIsFocused: () => true }));

let y = 0;
const seen: { y?: number; hidden: boolean }[] = [];
function Photo() {
  const { ref, hidden } = useLanding("0-cena", "locro", 20);
  // The host view as the native side answers it.
  useLayoutEffect(() => {
    ref.current = { measureInWindow: (f: (x: number, y: number, w: number, h: number) => void) => f(20, y, 360, 270) } as never;
  }, [ref]);
  seen.push({ y: useFlight()?.landings["0-cena"]?.y, hidden });
  return null;
}

/** In short steps, so React renders between timers as it does on the phone (one long jump also trips over the fake clock's cancelled intervals and never returns). */
async function pass(ms: number) {
  for (let t = 0; t < ms; t += 10) await act(async () => jest.advanceTimersByTime(10));
}

beforeEach(() => {
  jest.useFakeTimers();
  seen.length = 0;
});
afterEach(() => {
  endFlight();
  jest.useRealTimers();
});

it("follows a photo that moves after its first layout, and shows it once its plate is there", async () => {
  // First laid out without the list's top inset, like a busy start on iOS.
  y = 158;
  startFlight([
    { slot: "0-cena", recipeId: "locro", x: 100, y: 300, size: 60 },
    { slot: "6-cena", recipeId: "pizza-casera", x: 200, y: 300, size: 60 },
  ]);
  const root = createRoot();
  await act(async () =>
    root.render(
      <>
        <Photo />
        <FlightLayer />
      </>,
    ),
  );
  expect(seen.at(-1)).toEqual({ y: undefined, hidden: true });
  await pass(170);
  expect(seen.at(-1)).toEqual({ y: 158, hidden: true });
  y = 220;
  await pass(170);
  expect(seen.at(-1)).toEqual({ y: 220, hidden: true });
  // Landed: it shows without waiting for the plate of a day nobody can see.
  await pass(700);
  expect(seen.at(-1)!.hidden).toBe(false);
  await pass(4000);
  await act(async () => root.unmount());
});

it("shows a photo that only peeks over the tab bar as soon as its plate has faded", async () => {
  y = 1200; // its middle is below the fold of the test's 1334-point window
  startFlight([{ slot: "0-cena", recipeId: "locro", x: 100, y: 300, size: 60 }]);
  const root = createRoot();
  await act(async () =>
    root.render(
      <>
        <Photo />
        <FlightLayer />
      </>,
    ),
  );
  await pass(260);
  expect(seen.at(-1)!.hidden).toBe(true);
  // 160 to know where it is, 60 to gather, 200 to fade.
  await pass(200);
  expect(seen.at(-1)!.hidden).toBe(false);
  await act(async () => root.unmount());
});
