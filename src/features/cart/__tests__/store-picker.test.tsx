// «Cambiar de súper»: what each row says. A failed comparison offers «Probá de nuevo» (PRODUCT.md,
// rule 7), and a priced store that lacks products says how many (its total counts our estimate for them).

import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { StorePickerSheet } from "@/features/cart/StorePickerSheet";
import type { CompareRow } from "@/features/cart/useComparison";
import type { StoreMeta } from "@/lib/store-meta";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));

const meta = (id: string, name: string) => ({ id, name }) as unknown as StoreMeta;
const rows: CompareRow[] = [
  { meta: meta("coto", "Coto Digital"), cart: null, state: { kind: "priced", total: 50000, estimated: false }, auto: true, notFound: 0 },
  { meta: meta("dia", "Día"), cart: null, state: { kind: "priced", total: 48000, estimated: false }, auto: true, notFound: 2 },
  { meta: meta("carrefour", "Carrefour"), cart: null, state: { kind: "failed", reason: "Tardó demasiado en responder" }, auto: true, notFound: 0 },
];

function texts(node: TestInstance): string[] {
  return node.queryAll((n) => n.type === "Text").map((n) => n.children.filter((c) => typeof c === "string").join(""));
}

it("says «Probá de nuevo» on a failed comparison and how many products a store doesn't have", async () => {
  const root = createRoot();
  await act(async () =>
    root.render(<StorePickerSheet open onClose={() => {}} onPick={() => {}} rows={rows} current="coto" cheapest={null} cheapestLabel="" promoLine={() => null} onCompare={() => {}} onRetry={() => {}} />),
  );
  const shown = texts(root.container);
  expect(shown).toContain("Probá de nuevo");
  expect(shown).not.toContain("Reintentar");
  expect(shown).toContain("No tiene 2 productos");
  expect(shown.filter((t) => t.startsWith("No tiene"))).toHaveLength(1);
  const labels = root.container.queryAll((n) => typeof n.props.accessibilityLabel === "string").map((n) => n.props.accessibilityLabel as string);
  expect(labels).toContain("Probá de nuevo con Carrefour");
  expect(labels.some((l) => l.startsWith("Día,") && l.includes("No tiene 2 productos"))).toBe(true);
  await act(async () => root.unmount());
});

it("a total with part of it at our estimate says «estimado», on screen and to screen readers", async () => {
  const root = createRoot();
  const partial: CompareRow[] = [rows[0], { ...rows[1], state: { kind: "priced", total: 48000, estimated: true }, notFound: 0 }];
  await act(async () =>
    root.render(<StorePickerSheet open onClose={() => {}} onPick={() => {}} rows={partial} current="coto" cheapest={null} cheapestLabel="" promoLine={() => null} onCompare={() => {}} onRetry={() => {}} />),
  );
  expect(texts(root.container).filter((t) => t === "Total estimado: faltan precios")).toHaveLength(1);
  const labels = root.container.queryAll((n) => typeof n.props.accessibilityLabel === "string").map((n) => n.props.accessibilityLabel as string);
  expect(labels.some((l) => l.startsWith("Día,") && l.includes("estimado"))).toBe(true);
  expect(labels.some((l) => l.startsWith("Coto Digital,") && l.includes("estimado"))).toBe(false);
  await act(async () => root.unmount());
});
