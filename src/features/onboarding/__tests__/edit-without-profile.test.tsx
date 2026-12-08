// An edit link (quecomo://empezar?paso=super&editar=1) with no saved profile, as on a fresh install
// or after "Borrar mis datos", is a first run: it must not offer "Guardar" on one step, which would
// save a profile that never answered the allergies question.

import { act } from "react";
import { createRoot } from "test-renderer";

jest.mock("expo-haptics", () => ({ selectionAsync: jest.fn(() => Promise.resolve()), impactAsync: jest.fn(() => Promise.resolve()), notificationAsync: jest.fn(() => Promise.resolve()), ImpactFeedbackStyle: {}, NotificationFeedbackType: {} }));
jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("@/components/ui/shake", () => ({ useShake: () => ({ style: {}, shake: jest.fn() }) }));
jest.mock("expo-router", () => ({
  router: { canGoBack: jest.fn(() => true), back: jest.fn(), replace: jest.fn(), navigate: jest.fn() },
  useLocalSearchParams: () => ({ editar: "1", paso: "super" }),
  usePreventRemove: () => () => {},
  useIsFocused: () => true,
}));
jest.mock("@/features/onboarding/commit", () => ({ commitOnboarding: jest.fn(), saveEditedStep: jest.fn(() => null) }));

const { Onboarding } = require("@/features/onboarding/Onboarding");
const { getState } = require("@/lib/app-state");

it("opens the first run, not the edit of one step", async () => {
  expect(getState().profile).toBeNull();
  const root = createRoot();
  await act(async () => root.render(<Onboarding />));
  // The first run loads its saved draft before showing a step.
  await act(async () => {
    await new Promise((r) => setImmediate(r));
  });
  const labels = root.container.queryAll((n) => n.props.accessibilityRole === "button").map((n) => n.props.accessibilityLabel);
  expect(labels).not.toContain("Guardar");
  // The link asked for the store step, past the allergies: the first run opens no further than those.
  expect(labels).toContain("No, nadie");
  expect(JSON.stringify(root.container.toJSON())).not.toContain("¿Dónde hacés las compras?");
  await act(async () => root.unmount());
});
