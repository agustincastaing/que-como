// Ticking the recipe's steps: a tick per tap, and the tap that completes them gets the success
// haptic instead (never both). Opening a recipe whose steps were already ticked celebrates nothing.

import { act } from "react";
import { createRoot } from "test-renderer";
import { notifyHaptic, tapHaptic } from "@/components/ui/haptics";
import { hydrateAppState } from "@/lib/app-state";
import { catalog } from "@/lib/catalog";
import { finishesSteps, RecipeScreen } from "../RecipeScreen";

const recipe = catalog.recipes.find((r) => r.steps.length >= 3)!;

jest.mock("react-native-worklets", () => ({ scheduleOnRN: (f: (...a: unknown[]) => void, ...a: unknown[]) => f(...a) }));
jest.mock("react-native-reanimated", () => {
  const mock = require("../../../../jest/reanimated-mock");
  class Keyframe {
    duration = () => this;
    delay = () => this;
    reduceMotion = () => this;
  }
  return new Proxy(mock, { get: (t, k) => (k === "Keyframe" ? Keyframe : k === "useAnimatedReaction" ? () => {} : t[k]) });
});
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => {
  const passthrough = ({ children }: { children: unknown }) => children;
  return {
    router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn(), dismissTo: jest.fn() },
    useLocalSearchParams: () => ({ id: require("@/lib/catalog").catalog.recipes.find((r: { steps: string[] }) => r.steps.length >= 3).id }),
    useIsFocused: () => true,
    useIsPreview: () => false,
    usePreventZoomTransitionDismissal: () => {},
    Link: Object.assign(passthrough, { AppleZoomTarget: passthrough, AppleZoom: passthrough }),
  };
});
jest.mock("expo-keep-awake", () => ({ activateKeepAwakeAsync: jest.fn(async () => {}), deactivateKeepAwake: jest.fn(async () => {}) }));
jest.mock("expo-notifications", () => ({}));
jest.mock("react-native-webview", () => ({ WebView: () => null }));
jest.mock("@/components/ui/haptics", () => ({ tapHaptic: jest.fn(), softHaptic: jest.fn(), landHaptic: jest.fn(), notifyHaptic: jest.fn() }));

it("knows which tap finishes the steps", () => {
  expect(finishesSteps([0, 1], 2, 3)).toBe(true);
  expect(finishesSteps([0], 2, 3)).toBe(false);
  // Un-ticking the last one finishes nothing.
  expect(finishesSteps([0, 1, 2], 2, 3)).toBe(false);
});

type Root = ReturnType<typeof createRoot>;
const steps = (root: Root) => root.container.queryAll((n) => typeof n.props?.accessibilityLabel === "string" && n.props.accessibilityLabel.startsWith("Paso "));
/** From the step's host view up to the Tappable that holds its onPress. */
async function tap(root: Root, i: number) {
  let fiber = steps(root)[i]?.unstable_fiber ?? null;
  while (fiber && typeof fiber.memoizedProps?.onPress !== "function") fiber = fiber.return;
  if (!fiber) throw new Error(`no step ${i}`);
  const onPress = fiber.memoizedProps.onPress as () => void;
  await act(async () => onPress());
}

beforeAll(async () => {
  await hydrateAppState();
});

it("each tick ticks; the one that completes the recipe is the success alone, and un-ticking then re-ticking celebrates again", async () => {
  const root = createRoot();
  await act(async () => root.render(<RecipeScreen />));
  expect(steps(root)).toHaveLength(recipe.steps.length);
  jest.mocked(tapHaptic).mockClear();
  jest.mocked(notifyHaptic).mockClear();

  for (let i = 0; i < recipe.steps.length - 1; i++) await tap(root, i);
  expect(tapHaptic).toHaveBeenCalledTimes(recipe.steps.length - 1);
  expect(notifyHaptic).not.toHaveBeenCalled();

  await tap(root, recipe.steps.length - 1);
  expect(tapHaptic).toHaveBeenCalledTimes(recipe.steps.length - 1);
  expect(notifyHaptic).toHaveBeenCalledTimes(1);
  expect(notifyHaptic).toHaveBeenCalledWith("success");

  await tap(root, 0); // un-tick: a plain tick
  expect(tapHaptic).toHaveBeenCalledTimes(recipe.steps.length);
  await tap(root, 0); // done again
  expect(notifyHaptic).toHaveBeenCalledTimes(2);
  expect(tapHaptic).toHaveBeenCalledTimes(recipe.steps.length);
  await act(async () => root.unmount());

  // Opening it again (the ticks live for the session): every step is already done, and nothing fires.
  jest.mocked(tapHaptic).mockClear();
  jest.mocked(notifyHaptic).mockClear();
  const again = createRoot();
  await act(async () => again.render(<RecipeScreen />));
  expect(steps(again).every((n) => n.props.accessibilityState?.checked)).toBe(true);
  expect(notifyHaptic).not.toHaveBeenCalled();
  expect(tapHaptic).not.toHaveBeenCalled();
  await act(async () => again.unmount());
});
