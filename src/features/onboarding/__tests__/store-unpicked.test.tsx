// «¿Dónde comprás?» starts with no store picked: the default the types need is never shown as the person's answer,
// and going on without one says so over the stores, not beside the postal code.

import { act } from "react";
import { createRoot } from "test-renderer";
import type { StepDef } from "../step-defs";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props: object) => <View {...props} /> };
});

const { draftFromProfile, finalProfile, newDraft, sanitizeDraft } = require("../draft");
const { STEPS } = require("../step-defs");
const { SuperStep } = require("../steps/SuperStep");

const validate = (STEPS as StepDef[]).find((s) => s.id === "super")!.validate!;
const PICK = "Elegí dónde comprás.";
const now = Date.parse("2026-12-31T10:00:00-03:00");

async function render(props: object) {
  const root = createRoot();
  await act(async () => root.render(<SuperStep set={() => {}} today="2026-12-31" now={now} {...props} />));
  const all = (test: (p: Record<string, any>) => boolean) => root.container.queryAll((n) => test(n.props));
  return { root, all, text: () => JSON.stringify(root.container.toJSON()) };
}

it("won't go on until a store is picked, whatever the postal code", () => {
  expect(validate(newDraft(), { laAnonima: "unknown" })).toBe(PICK);
  expect(validate({ ...newDraft(), postalCode: "14" }, { laAnonima: "unknown" })).toBe(PICK);
  expect(validate({ ...newDraft(), storeTouched: true }, { laAnonima: "unknown" })).toBeNull();
});

it("shows no store as picked, and the reason leaves the postal code alone", async () => {
  const { root, all, text } = await render({ d: newDraft(), error: PICK, attempt: 1 });
  expect(all((p) => p.accessibilityState?.checked === true || p.accessibilityState?.selected === true)).toHaveLength(0);
  expect(text()).toContain(PICK);
  // The field keeps its own hint.
  expect(all((p) => p.accessibilityLabel === "Código postal")[0].props.accessibilityHint).toBe("Opcional, para precios de tu zona.");
  await act(async () => root.unmount());
});

it("a tap picks it, Coto included", async () => {
  const set = jest.fn();
  const { root, all } = await render({ d: newDraft(), set });
  const host = all((p) => p.accessibilityLabel === "Coto")[0] as any;
  let fiber = host.unstable_fiber;
  while (typeof fiber.memoizedProps?.onPress !== "function") fiber = fiber.return;
  await act(async () => fiber.memoizedProps.onPress());
  expect(set).toHaveBeenCalledWith({ store: "coto", storeTouched: true });
  await act(async () => root.unmount());
});

it("a store answered before stays answered: from Vos, a recovered profile or a draft of an older version", () => {
  expect(draftFromProfile(finalProfile(newDraft()), [], 1).storeTouched).toBe(true);
  expect(sanitizeDraft({ ...newDraft(), storeTouched: true }).storeTouched).toBe(true);
  const { storeTouched: _, ...old } = newDraft();
  expect(sanitizeDraft({ ...old, store: "dia" }).storeTouched).toBe(true);
  expect(sanitizeDraft({ ...old, fromProfile: true }).storeTouched).toBe(true);
  expect(sanitizeDraft(old).storeTouched).toBe(false);
});
