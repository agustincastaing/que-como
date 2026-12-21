// The store step: La Anónima prices by branch, so there the postal code isn't optional.

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));

const { newDraft } = require("../draft");
const { STEPS } = require("../step-defs");

const validate = (STEPS as import("../step-defs").StepDef[]).find((s) => s.id === "super")!.validate!;

it("asks for the postal code only when the store is La Anónima", () => {
  expect(validate({ ...newDraft(), store: "laanonima", postalCode: "" })).toBe("La Anónima tiene precios por sucursal: poné tu código postal.");
  expect(validate({ ...newDraft(), store: "laanonima", postalCode: "8400" })).toBeNull();
  expect(validate({ ...newDraft(), store: "coto", postalCode: "" })).toBeNull();
  // A postal code that is there but wrong says so first, whatever the store.
  expect(validate({ ...newDraft(), store: "laanonima", postalCode: "84" })).toBe("Son 4 números, ej.: 1414.");
});
