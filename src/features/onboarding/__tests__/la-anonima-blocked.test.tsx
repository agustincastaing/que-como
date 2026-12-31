// Editing the store step from Vos: La Anónima with a postal code where it doesn't sell online can't be saved, also
// when that answer arrives after the code was typed (the step's validation reads it as React state, not a cache the
// React Compiler wouldn't see change).

import { act } from "react";
import { createRoot } from "test-renderer";

jest.mock("expo-haptics", () => ({ selectionAsync: jest.fn(() => Promise.resolve()), impactAsync: jest.fn(() => Promise.resolve()), notificationAsync: jest.fn(() => Promise.resolve()), ImpactFeedbackStyle: {}, NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" } }));
jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("@/components/ui/shake", () => ({ useShake: () => ({ style: {}, shake: jest.fn() }) }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props: object) => <View {...props} /> };
});
const mockRouter = { canGoBack: jest.fn(() => true), back: jest.fn(), replace: jest.fn(), navigate: jest.fn(), push: jest.fn() };
jest.mock("expo-router", () => ({ router: mockRouter, useLocalSearchParams: () => ({ editar: "1", paso: "super" }), usePreventRemove: () => () => {}, useIsFocused: () => true }));
jest.mock("@/lib/app-state", () => {
  const actual = jest.requireActual("@/lib/app-state");
  let state: unknown = null;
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
// La Anónima answers 1425 (Buenos Aires city) only when the test lets it: after the code is in.
const mockWaiting: ((value: null) => void)[] = [];
jest.mock("@/lib/stores/laanonima", () => ({
  ...jest.requireActual("@/lib/stores/laanonima"),
  laAnonimaBranch: () => new Promise((resolve) => mockWaiting.push(resolve)),
}));

const { Onboarding } = require("@/features/onboarding/Onboarding");
const { saveEditedStep } = require("@/features/onboarding/commit");

/** The props of the nearest component above `label`'s host view that has an onPress (Button, OptionCard). */
function pressable(root: ReturnType<typeof createRoot>, label: string) {
  const host = root.container.queryAll((n) => n.props.accessibilityLabel === label)[0];
  let fiber = host?.unstable_fiber ?? null;
  while (fiber && typeof fiber.memoizedProps?.onPress !== "function") fiber = fiber.return;
  if (!fiber) throw new Error(`no «${label}»`);
  return fiber.memoizedProps as { onPress: () => void };
}

it("won't save La Anónima at a postal code where it doesn't sell online, told after the code was typed", async () => {
  const root = createRoot();
  await act(async () => root.render(<Onboarding />));
  const text = () => JSON.stringify(root.container.toJSON());

  await act(async () => pressable(root, "La Anónima").onPress());
  const field = root.container.queryAll((n) => typeof n.props.onChangeText === "function")[0];
  await act(async () => field.props.onChangeText("1425"));
  // The answer arrives now, with the draft unchanged.
  expect(mockWaiting.length).toBeGreaterThan(0);
  await act(async () => mockWaiting.forEach((answer) => answer(null)));
  expect(text()).toContain("La Anónima no vende online en ese código postal.");

  await act(async () => pressable(root, "Guardar").onPress());
  expect(saveEditedStep).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
