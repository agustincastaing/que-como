// A "Guardar"/"Continuar" that can't go on says no: the button shakes once, the hand feels a warning
// (not the tap of going on), the reason shows, and the flow stays on the step.

import { act } from "react";
import { createRoot } from "test-renderer";
import * as Haptics from "expo-haptics";

jest.mock("expo-haptics", () => ({ selectionAsync: jest.fn(() => Promise.resolve()), impactAsync: jest.fn(() => Promise.resolve()), notificationAsync: jest.fn(() => Promise.resolve()), ImpactFeedbackStyle: {}, NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" } }));
jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
const mockShake = jest.fn();
jest.mock("@/components/ui/shake", () => ({ useShake: () => ({ style: {}, shake: mockShake }) }));
const mockRouter = { canGoBack: jest.fn(() => true), back: jest.fn(), replace: jest.fn(), navigate: jest.fn() };
// Editing the store step from Vos: the only step that validates (the postal code) rather than blocking.
jest.mock("expo-router", () => ({ router: mockRouter, useLocalSearchParams: () => ({ editar: "1", paso: "super" }), usePreventRemove: () => () => {}, useIsFocused: () => true }));
jest.mock("@/lib/app-state", () => {
  const actual = jest.requireActual("@/lib/app-state");
  let state: unknown = null;
  // Built on first use: draft.ts imports this module, so it can't be read while the mock is made.
  const getState = () => {
    if (!state) {
      const { finalProfile: profileOf, newDraft: draft } = jest.requireActual("@/features/onboarding/draft");
      state = { ...actual.getState(), profile: profileOf(draft()), plan: null, tweaks: { ...actual.getState().tweaks, pantry: {} } };
    }
    return state;
  };
  return { ...actual, getState };
});
jest.mock("@/features/onboarding/commit", () => ({ commitOnboarding: jest.fn(), saveEditedStep: jest.fn(() => null) }));

const { Onboarding } = require("@/features/onboarding/Onboarding");

/** The footer's Button (its own props: `disabled`, `haptic`, `onPress`), from its host view. */
function button(root: ReturnType<typeof createRoot>, label: string) {
  const host = root.container.queryAll((n) => n.props.accessibilityLabel === label && n.props.accessibilityRole === "button")[0];
  let fiber = host?.unstable_fiber ?? null;
  while (fiber && !(fiber.memoizedProps?.label === label && typeof fiber.memoizedProps.onPress === "function")) fiber = fiber.return;
  if (!fiber) throw new Error(`no «${label}»`);
  return fiber.memoizedProps as { disabled?: boolean; haptic?: boolean; onPress: () => void };
}
const { saveEditedStep } = require("@/features/onboarding/commit");

beforeEach(() => jest.clearAllMocks());

it("shakes and warns instead of going on, and keeps the step", async () => {
  const root = createRoot();
  await act(async () => root.render(<Onboarding />));
  const text = () => JSON.stringify(root.container.toJSON());
  expect(text()).toContain("¿Dónde hacés las compras?");

  // A postal code that's too short: the step changed, so "Guardar" is on, but it can't save.
  const field = root.container.queryAll((n) => typeof n.props.onChangeText === "function")[0];
  await act(async () => field.props.onChangeText("14"));
  const save = button(root, "Guardar");
  expect(save.disabled).toBeFalsy();
  // The button leaves the tick to the screen, which knows whether this press goes on.
  expect(save.haptic).toBe(false);
  await act(async () => save.onPress());

  expect(mockShake).toHaveBeenCalledTimes(1);
  expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
  expect(Haptics.notificationAsync).toHaveBeenCalledWith("warning");
  expect(Haptics.selectionAsync).not.toHaveBeenCalled();
  expect(text()).toContain("Revisá el código postal");
  expect(saveEditedStep).not.toHaveBeenCalled();
  expect(mockRouter.back).not.toHaveBeenCalled();

  // Fixed, it saves with the plain tap of going on.
  await act(async () => field.props.onChangeText("1414"));
  await act(async () => button(root, "Guardar").onPress());
  expect(mockShake).toHaveBeenCalledTimes(1);
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
  expect(saveEditedStep).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});
