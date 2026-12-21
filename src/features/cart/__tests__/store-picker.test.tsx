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

it("a store that can't be priced where the person is says why, offers no comparison, and its tap goes where to fix it", async () => {
  const root = createRoot();
  const fix: string[] = [];
  let closed = 0;
  let picked = 0;
  const withLa: CompareRow[] = [rows[0], { meta: meta("laanonima", "La Anónima"), cart: null, state: { kind: "idle" }, auto: false, notFound: 0 }];
  await act(async () =>
    root.render(
      <StorePickerSheet
        open
        onClose={() => closed++}
        onPick={() => picked++}
        rows={withLa}
        current="coto"
        cheapest={null}
        cheapestLabel=""
        promoLine={() => null}
        onCompare={() => {}}
        onRetry={() => {}}
        unavailable={(id) => (id === "laanonima" ? "Necesita tu código postal" : null)}
        onUnavailable={(id) => fix.push(id)}
      />,
    ),
  );
  const shown = texts(root.container);
  expect(shown).toContain("Necesita tu código postal");
  expect(shown).not.toContain("Comparar");
  const la = root.container.queryAll((n) => n.props.accessibilityRole === "radio" && String(n.props.accessibilityLabel).startsWith("La Anónima"))[0];
  expect(la.props.accessibilityLabel).toBe("La Anónima, Necesita tu código postal");
  // The Tappable's own onPress, up from its host view.
  let fiber = la.unstable_fiber;
  while (fiber && typeof fiber.memoizedProps?.onPress !== "function") fiber = fiber.return;
  await act(async () => fiber!.memoizedProps.onPress());
  expect({ fix, closed, picked }).toEqual({ fix: ["laanonima"], closed: 1, picked: 0 });
  await act(async () => root.unmount());
});

it("a store that found none of the list says so, without a total that would be all our estimate", async () => {
  const root = createRoot();
  const lines = [{ ingredientId: "leche", needed: 1000, status: "not-found" }, { ingredientId: "arroz", needed: 500, status: "not-found" }];
  const none: CompareRow = { meta: meta("changomas", "ChangoMás"), cart: { data: { lines } } as unknown as CompareRow["cart"], state: { kind: "priced", total: 4700, estimated: true }, auto: true, notFound: 2 };
  await act(async () =>
    root.render(<StorePickerSheet open onClose={() => {}} onPick={() => {}} rows={[rows[0], none]} current="coto" cheapest={null} cheapestLabel="" promoLine={() => null} onCompare={() => {}} onRetry={() => {}} />),
  );
  const shown = texts(root.container);
  expect(shown).toContain("No tiene ninguno de la lista");
  expect(shown.join(" ")).not.toContain("4.700");
  expect(shown).not.toContain("Total estimado: faltan precios");
  await act(async () => root.unmount());
});
