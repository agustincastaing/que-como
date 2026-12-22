// The table as it's drawn: the plates another screen hands over start where they were, each in its own place.

import { act } from "react";
import { createRoot } from "test-renderer";
import { WELCOME_TABLE } from "@/features/onboarding/welcome-dishes";
import { useCamera } from "../camera";
import { ringFor, settledPlates, nextPlates } from "../plates";
import { Table } from "../Table";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("expo-router", () => ({ useIsFocused: () => true }));
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props: object) => <View {...props} /> };
});

function Screen() {
  const camera = useCamera({ x: 200, y: 250, r: 120, hub: 0.4, spin: 0 });
  return <Table camera={camera} r={120} left={WELCOME_TABLE} dishes={null} people={{ adults: 2, kids: 0 }} />;
}

it("the welcome's plates leave from seven different places, not from one", async () => {
  jest.useFakeTimers();
  const root = createRoot();
  await act(async () => root.render(<Screen />));
  type Style = { width?: number; transform?: { translateX?: number; translateY?: number }[] };
  const flat = (x: unknown): Style => Object.assign({}, ...[x].flat(4).filter(Boolean));
  const plates = root.container.queryAll((n) => {
    const st = flat(n.props.style);
    return st.width === 140 && !!st.transform;
  });
  expect(plates).toHaveLength(WELCOME_TABLE.dishes.length);
  const places = new Set(plates.map((n) => flat(n.props.style).transform!.map((t) => Math.round(t.translateX ?? t.translateY ?? 0)).join()));
  expect(places.size).toBe(WELCOME_TABLE.dishes.length);
  await act(async () => jest.runOnlyPendingTimers());
  await act(async () => root.unmount());
  jest.useRealTimers();
});

it("dragging the budget never piles up the plates that leave", () => {
  const week = (n: number) => Array.from({ length: 14 }, (_, i) => ({ slot: `${i}`, recipeId: `${n}-${i}` }));
  let items = settledPlates(week(0), ringFor(14, 120));
  for (let n = 1; n <= 20; n++) items = nextPlates(items, week(n));
  expect(items.filter((p) => !p.out)).toHaveLength(14);
  expect(items.filter((p) => p.out).length).toBeLessThanOrEqual(14);
});
