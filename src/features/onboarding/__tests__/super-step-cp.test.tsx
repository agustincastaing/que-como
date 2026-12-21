// The store step and La Anónima: it prices by branch, so there the postal code isn't optional, and a postal code
// where it doesn't sell online gets a note.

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
// What La Anónima answers per postal code: a branch, none there (null), or a failure (missing).
const mockAnswers: Record<string, { id: string; name: string } | null> = { "8400": { id: "4", name: "Bariloche Centro" }, "1425": null };
const mockBranch = jest.fn(async (cp: string) => {
  if (cp in mockAnswers) return mockAnswers[cp];
  throw new Error("offline");
});
jest.mock("@/lib/stores/laanonima", () => ({
  ...jest.requireActual("@/lib/stores/laanonima"),
  laAnonimaBranch: (cp: string) => mockBranch(cp),
  knownLaAnonimaBranch: (cp: string) => mockAnswers[cp],
}));

const { newDraft } = require("../draft");
const { STEPS } = require("../step-defs");
const { SuperStep } = require("../steps/SuperStep");

const validate = (STEPS as StepDef[]).find((s) => s.id === "super")!.validate!;
const NOTE = "La Anónima no vende online en ese código postal.";

it("asks for the postal code only when the store is La Anónima", () => {
  expect(validate({ ...newDraft(), store: "laanonima", postalCode: "" })).toBe("La Anónima tiene precios por sucursal: poné tu código postal.");
  expect(validate({ ...newDraft(), store: "laanonima", postalCode: "8400" })).toBeNull();
  expect(validate({ ...newDraft(), store: "coto", postalCode: "" })).toBeNull();
  // A postal code that is there but wrong says so first, whatever the store.
  expect(validate({ ...newDraft(), store: "laanonima", postalCode: "84" })).toBe("Son 4 números, ej.: 1414.");
});

it("won't go on with a postal code where La Anónima doesn't sell online; an unknown answer doesn't hold it back", () => {
  expect(validate({ ...newDraft(), store: "laanonima", postalCode: "1425" })).toBe(NOTE);
  expect(validate({ ...newDraft(), store: "laanonima", postalCode: "9999" })).toBeNull();
  expect(validate({ ...newDraft(), store: "coto", postalCode: "1425" })).toBeNull();
});

it("says when La Anónima doesn't sell online at that postal code, and nothing when the lookup fails", async () => {
  const today = "2026-12-21";
  const now = Date.parse("2026-12-21T10:00:00-03:00");
  const root = createRoot();
  const text = () => JSON.stringify(root.container.toJSON());
  const show = (store: string, postalCode: string) => act(async () => root.render(<SuperStep d={{ ...newDraft(), store, postalCode }} set={() => {}} today={today} now={now} />));

  await show("laanonima", "1425");
  expect(text()).toContain(NOTE);
  await show("laanonima", "8400");
  expect(text()).not.toContain(NOTE);
  await show("laanonima", "9999");
  expect(text()).not.toContain(NOTE);
  // Another store never asks La Anónima.
  mockBranch.mockClear();
  await show("coto", "1425");
  expect(text()).not.toContain(NOTE);
  expect(mockBranch).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
