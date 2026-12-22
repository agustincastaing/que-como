// The welcome: the promise, the dish at the front of the table with what it costs, and one button.

import { act } from "react";
import { createRoot } from "test-renderer";
import { recipesById } from "@/lib/catalog";
import { WELCOME_DISHES } from "@/features/onboarding/welcome-dishes";
import { nearestPlate, Welcome } from "@/features/onboarding/Welcome";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-gesture-handler", () => ({ GestureDetector: ({ children }: { children: React.ReactNode }) => children, usePanGesture: () => ({}) }));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, Redirect: () => null, useIsFocused: () => true }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  const Image = (props: object) => <View {...props} />;
  Image.prefetch = () => Promise.resolve(true);
  return { Image };
});

it("says the promise, the dish at the front with its price, and one Empezar", async () => {
  const root = createRoot();
  await act(async () => root.render(<Welcome />));
  // The table is drawn once the copy under it has been measured.
  const copy = root.container.queryAll((n) => typeof n.props.onLayout === "function").at(-1)!;
  await act(async () => root.container.queryAll((n) => typeof n.props.onLayout === "function").forEach((n) => n.props.onLayout({ nativeEvent: { layout: { x: 0, y: 560, width: 353, height: 130 } } })));
  expect(copy).toBeTruthy();
  const text = JSON.stringify(root.container.toJSON());
  const front = recipesById.get(WELCOME_DISHES[nearestPlate(0)].recipeId)!;
  for (const s of ["La semana ", "resuelta", "Qué cocinar, cuánto sale y en qué súper te sale menos.", front.name, "por porción", "Empezar"]) expect(text).toContain(s);
  await act(async () => root.unmount());
});

it("the front plate is the one at the bottom, all the way round and both ways", () => {
  const n = WELCOME_DISHES.length;
  const step = (2 * Math.PI) / n;
  for (let turn = -2 * n; turn <= 2 * n; turn++) {
    const rot = turn * step + 0.1;
    const i = nearestPlate(rot);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(n);
    // Its angle on screen is within half a place of straight down.
    const a = -Math.PI / 2 + i * step + rot;
    expect(Math.sin(a)).toBeGreaterThan(Math.cos(step / 2) - 1e-9);
  }
});

it("every dish on it is in the catalog", () => {
  for (const d of WELCOME_DISHES) expect(recipesById.get(d.recipeId)).toBeTruthy();
});
