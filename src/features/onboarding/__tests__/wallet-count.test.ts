// The payment step's counter rolls its number: the sentence is split around it, word by word.

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));

const { countParts } = require("@/features/promos/WalletStep");

it("splits the count out of the line and keeps every word", () => {
  expect(countParts("Hay 12 promos para vos esta semana en Carrefour y Día, a confirmar")).toEqual({
    before: "Hay",
    n: "12",
    after: ["promos", "para", "vos", "esta", "semana", "en", "Carrefour", "y", "Día,", "a", "confirmar"],
  });
  expect(countParts("Hay 1 promo para vos esta semana en 3 súper")?.n).toBe("1");
});

it("leaves a line without a count alone", () => {
  expect(countParts("Todavía ninguna promo online para lo que marcaste")).toBeNull();
});
