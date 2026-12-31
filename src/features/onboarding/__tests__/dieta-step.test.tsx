// «Más verdura» and «Menos carne roja», under the four diets: two switches that say their state, the second one only
// with «De todo».

import { act } from "react";
import { createRoot } from "test-renderer";
import { type Draft, newDraft } from "@/features/onboarding/draft";

jest.mock("expo-haptics", () => ({ selectionAsync: jest.fn(() => Promise.resolve()), impactAsync: jest.fn(() => Promise.resolve()), notificationAsync: jest.fn(() => Promise.resolve()), ImpactFeedbackStyle: {}, NotificationFeedbackType: {} }));
jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));

const { DietaStep } = require("@/features/onboarding/steps/DietaStep");

async function chips(over: Partial<Draft>) {
  const set = jest.fn();
  const root = createRoot();
  await act(async () => root.render(<DietaStep d={{ ...newDraft(), ...over }} set={set} today="2026-12-21" now={0} />));
  const boxes = root.container.queryAll((n) => n.props.accessibilityRole === "checkbox");
  return { set, boxes, text: JSON.stringify(root.container.toJSON()), close: () => act(async () => root.unmount()) };
}

it("both are there with «De todo», off, and a tap turns one on", async () => {
  const { set, boxes, text, close } = await chips({});
  expect(text).toContain("Si querés:");
  expect(text).toContain("Más verdura");
  expect(text).toContain("Menos carne roja");
  expect(boxes.map((b) => b.props.accessibilityState.checked)).toEqual([false, false]);
  await act(async () => boxes[0].props.onClick({}));
  expect(set).toHaveBeenCalledWith({ moreVeg: true });
  await close();
});

it("on, it says so, and a tap leaves it absent, never false", async () => {
  const { set, boxes, close } = await chips({ moreVeg: true, lessRedMeat: true });
  expect(boxes.map((b) => b.props.accessibilityState.checked)).toEqual([true, true]);
  await act(async () => boxes[1].props.onClick({}));
  expect(set).toHaveBeenCalledWith({ lessRedMeat: undefined });
  await close();
});

it("another diet only has «Más verdura»", async () => {
  const { boxes, text, close } = await chips({ diet: "vegetariano", lessRedMeat: true });
  expect(boxes).toHaveLength(1);
  expect(text).not.toContain("Menos carne roja");
  await close();
});
