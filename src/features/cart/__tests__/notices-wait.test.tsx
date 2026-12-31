// What Compras says while La Anónima's prices wait: that they come, never that they failed.

import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { CartNotices } from "@/features/cart/CartNotices";
import type { CartWait } from "@/lib/cart-client";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));

const texts = (node: TestInstance) => node.queryAll((n) => n.type === "Text").map((n) => n.children.filter((c) => typeof c === "string").join(""));

async function say(wait: CartWait | null, errored = 0) {
  const root = createRoot();
  await act(async () => root.render(<CartNotices short="La Anónima" failed={false} offline={false} health={{ down: false, errored, notFound: 0 }} wait={wait} taccCount={0} onRetry={() => {}} onRefresh={() => {}} />));
  const out = texts(root.container);
  await act(async () => root.unmount());
  return out;
}

it("says why the prices are missing; only a pause can be tried now", async () => {
  expect(await say("turn")).toEqual(["La Anónima nos da los precios de a poco. Los que faltan llegan en unos minutos."]);
  const paused = await say("blocked");
  expect(paused[0]).toContain("La Anónima dejó de respondernos por un rato. Mientras, esos precios son nuestro estimado.");
  expect(paused).toContain("Probá de nuevo");
  expect(await say(null)).toEqual([]);
});

it("a price that did fail still offers «Probá de nuevo»", async () => {
  expect(await say("turn", 1)).toContain("Probá de nuevo");
});
