// The welcome renders the three decisions, the facts that back them and one button.

import { act } from "react";
import { createRoot } from "test-renderer";
import { Welcome } from "@/features/onboarding/Welcome";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, Redirect: () => null, useIsFocused: () => true }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  const Image = (props: object) => <View {...props} />;
  Image.prefetch = () => Promise.resolve(true);
  return { Image };
});

it("says the promise, the facts and one Empezar", async () => {
  const root = createRoot();
  await act(async () => root.render(<Welcome />));
  const text = JSON.stringify(root.container.toJSON());
  for (const s of [
    "La semana ",
    "resuelta",
    "Qué cocinar, cuánto sale y en qué súper te sale menos.",
    "Precios reales de Coto, Carrefour, Día, Jumbo, Disco, Vea y ChangoMás.",
    "Qué día te conviene comprar con tu banco.",
    "Recetas sin TACC si en casa hay celíacos, y te marcamos qué productos revisar.",
    "por porción",
    "Empezar",
  ])
    expect(text).toContain(s);
  expect(text).not.toContain("Dejá de pensar");
  await act(async () => root.unmount());
});
