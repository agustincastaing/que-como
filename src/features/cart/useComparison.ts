// The week's cart at the other stores, for «Cambiar de súper» and the total card in Compras.
// The two default comparisons (cart-compare.ts) also run from ComparePrefetch as soon as the
// current store's list is in, whatever tab is open, so they are usually ready by the time Compras
// opens; here they share those answers (cart-client: same lines in flight are never asked twice).

import { useEffect, useState } from "react";
import type { AppState } from "@/lib/app-state";
import { storeHealth } from "@/lib/cart";
import { type CartView, useCart } from "@/lib/cart-client";
import { comparable, type CompareState, compareState, compareSummary, comparisonStores, mainSettled } from "@/lib/cart-compare";
import { shortStoreName, type StoreMeta, STORE_LIST } from "@/lib/store-meta";
import type { StoreId } from "@/lib/types";
import { askCompare, useCompareAsked } from "@/lib/ui-store";

export interface CompareRow {
  meta: StoreMeta;
  /** Null for a store nobody asked to compare this session whose saved prices aren't all current. */
  cart: CartView | null;
  state: CompareState;
  /** Compared without asking (the two default stores), vs. on demand. */
  auto: boolean;
  /** Products of the list this store doesn't have, when priced: its total counts our estimate for them. */
  notFound: number;
}

/** How many stores are compared on demand: every store but the current one and the two defaults. */
const ON_DEMAND = 5;

/**
 * The current store's cart next to the others. The defaults run in the background (2 store calls
 * at once) once the current list is in; one the person asks for, or a retry, starts right away and
 * goes at full speed: they are watching it. Each row says what its cart is really doing.
 */
export function useComparison(app: AppState, cart: CartView) {
  const stores = STORE_LIST;
  const asked = useCompareAsked();
  const settled = mainSettled(cart);
  const [a, b] = comparisonStores(app.store);
  // «Comparar» on a default row (before the list is in, or after a failure) starts it too.
  const cartA = useCart(app, a, { enabled: settled || asked.includes(a), background: true });
  const cartB = useCart(app, b, { enabled: settled || asked.includes(b), background: true });
  const others = stores.map((st) => st.id).filter((id) => id !== app.store && id !== a && id !== b);
  // A fixed number of hooks (STORES doesn't change at runtime); a store not asked for only reads saved prices.
  // Not held back until the current list is in: a row saying «Comparando…» must be a cart on its way.
  const extra = [
    useCart(app, others[0], { enabled: asked.includes(others[0]) }),
    useCart(app, others[1], { enabled: asked.includes(others[1]) }),
    useCart(app, others[2], { enabled: asked.includes(others[2]) }),
    useCart(app, others[3], { enabled: asked.includes(others[3]) }),
    useCart(app, others[4], { enabled: asked.includes(others[4]) }),
  ].slice(0, Math.min(others.length, ON_DEMAND));

  const meta = (id: StoreId) => stores.find((st) => st.id === id);
  const rows: CompareRow[] = [];
  const push = (id: StoreId, c: CartView, auto: boolean) => {
    const m = meta(id);
    if (!m) return;
    const state = compareState(c);
    // Not asked for: its saved prices only if all of them are current ("ok": nothing to ask again). Otherwise "Comparar".
    const shown = auto || id === app.store || asked.includes(id) || (state.kind === "priced" && c.status === "ok") ? c : null;
    const notFound = shown && state.kind === "priced" && c.data ? storeHealth(c.data.lines).notFound : 0;
    rows.push({ meta: m, cart: shown, state: shown ? state : { kind: "idle" }, auto, notFound });
  };
  push(app.store, cart, true);
  push(a, cartA, true);
  push(b, cartB, true);
  others.slice(0, extra.length).forEach((id, i) => push(id, extra[i], false));

  // The defaults are still to come (or loading) while the current list is in.
  const pending = settled ? rows.filter((r) => r.auto && r.meta.id !== app.store && (r.state.kind === "loading" || r.state.kind === "idle")).map((r) => r.meta.id) : [];
  // With each row's total: no badge or figure that contradicts the totals on screen (compareSummary).
  const priced = rows.filter((r) => r.cart).map((r) => ({ id: r.meta.id, lines: comparable(r.cart), total: r.state.kind === "priced" ? r.state.total : undefined }));
  const name = (id: StoreId) => shortStoreName(meta(id)?.name ?? "");
  const summary = compareSummary({ current: app.store, carts: priced, pending, name });
  // The badge in the sheet comes from the same comparison, once the defaults are in. A tie gets none: no store is the cheapest alone.
  const cheapest = !summary || summary.kind === "pending" || summary.tied ? null : summary.kind === "cheapest" ? app.store : summary.id;
  /** Stores with their prices in, whether or not they add up to a verdict (too few products in common, a tie). */
  const compared = priced.filter((p) => p.lines).length;

  /** Still asking when looked at: a comparison without answers yet isn't one that came back empty. */
  const loading = rows.filter((r) => r.state.kind === "loading" || pending.includes(r.meta.id)).length;

  const compare = (id: StoreId) => askCompare(id);
  const retry = (id: StoreId) => rows.find((r) => r.meta.id === id)?.cart?.retry();
  return { rows, summary, cheapest, compared, loading, a, b, cartA, cartB, compare, retry };
}

/** After the JS thread has had a moment once `ready` turns true (launch, the first list), then stays true. */
export function useIdleOnce(ready: boolean, afterMs: number) {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!ready || idle) return;
    let handle: number | undefined;
    const t = setTimeout(() => {
      handle = requestIdleCallback(() => setIdle(true), { timeout: 2000 });
    }, afterMs);
    return () => {
      clearTimeout(t);
      if (handle !== undefined) cancelIdleCallback(handle);
    };
  }, [ready, idle, afterMs]);
  return idle;
}
