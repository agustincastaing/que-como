// Feeds the savings engine (lib/promos/engine.ts) with what the app already
// has: the feed on the phone, the wallet, and the carts Compras resolved per
// store (real totals, per aisle). Shared by Compras, Semana and the reminder.

import { useMemo, useState } from "react";
import type { AppState } from "@/lib/app-state";
import type { CartView } from "@/lib/cart-client";
import { addDays, dayRange, daysBetween, promoDay } from "@/lib/calendar";
import { type Advice, advise, type StoreCart } from "@/lib/promos/engine";
import { freshness } from "@/lib/promos/feed-schema";
import { issuerMap, usePromoFeed } from "@/lib/promos/feed";
import { usePromoLocal } from "@/lib/promos/local";
import type { Issuer, PromoFeed, UserWallet } from "@/lib/promos/types";
import type { Plan, StoreId } from "@/lib/types";
import { useNow } from "@/lib/use-now";
import { isUpcoming } from "@/lib/weeks";
import { buildLines, groupByAisle } from "@/features/cart/model";

export interface ShoppingWindow {
  today: string;
  /** The strip: today and the next days (5 to 7). */
  days: string[];
  /** When it makes sense to shop for this week: today until it starts (or today and tomorrow once it's running). */
  window: string[];
  /** The plan's first day, when it hasn't started yet. */
  start: string | null;
}

function shoppingWindow(plan: Pick<Plan, "startDate"> | null, now = new Date()): ShoppingWindow {
  const today = promoDay(now);
  if (plan && isUpcoming(plan, now)) {
    const start = plan.startDate;
    const n = Math.min(7, daysBetween(today, start) + 1);
    return { today, days: dayRange(today, Math.max(5, n)), window: dayRange(today, n), start };
  }
  return { today, days: dayRange(today, 5), window: [today, addDays(today, 1)], start: null };
}

const sameCart = (a: StoreCart | undefined, b: StoreCart) => !!a && a.store === b.store && a.total === b.total && JSON.stringify(a.aisles) === JSON.stringify(b.aisles);

/** A cart the engine can use: priced by the store, not stale. Null while it loads or fails. */
function storeCartOf(cart: CartView | null | undefined): StoreCart | null {
  if (!cart || cart.status !== "ok" || cart.stale || !cart.data) return null;
  const aisles: StoreCart["aisles"] = {};
  for (const g of groupByAisle(buildLines(cart.estimate, cart.data))) aisles[g.id] = g.total;
  return { store: cart.data.store, total: cart.total, aisles };
}

export interface ShoppingAdvice {
  advice: Advice;
  issuers: ReadonlyMap<string, Issuer>;
  reported: ReadonlySet<string>;
  feed: PromoFeed;
  wallet: UserWallet | null;
  win: ShoppingWindow;
  /** The carts the engine got, the person's first; a total of 0 is a store not priced yet. */
  carts: StoreCart[];
  capUsage: AppState["capUsage"];
  /** The person's store isn't priced yet: nothing to say. */
  pending: boolean;
  stale: boolean;
}

/** `carts`: the person's store first, then the ones Compras compares. */
export function useShoppingAdvice(app: AppState, carts: { store: StoreId; cart: CartView | null | undefined }[]): ShoppingAdvice {
  const { feed } = usePromoFeed();
  const local = usePromoLocal();
  const issuers = useMemo(() => issuerMap(feed), [feed]);
  const reported = useMemo(() => new Set(local.reported), [local.reported]);
  // The clock comes from useNow (it moves at midnight and when the app comes back to the front): a
  // `new Date()` read here would be cached per render by the React Compiler and the window would
  // keep showing the day the app was opened.
  const now = useNow();
  const win = useMemo(() => shoppingWindow(app.plan, now), [app.plan, now]);
  // While a cart re-prices (a line ticked, a quantity changed) the last settled one stands in, so the card doesn't blink.
  // Kept in state, updated during render when a priced cart changes (React re-runs only this hook's component first).
  const [settled, setSettled] = useState<ReadonlyMap<string, StoreCart>>(() => new Map());
  const priced = carts.map(({ store, cart }) => ({ store, cart, key: `${store}|${app.plan?.id}`, now: storeCartOf(cart) }));
  const changed = priced.filter((p) => p.now && !sameCart(settled.get(p.key), p.now));
  if (changed.length) setSettled((m) => new Map([...m, ...changed.map((p) => [p.key, p.now!] as const)]));
  // A store not priced yet goes in with no total: it names the store ("a confirmar") but adds no figures.
  const resolved: StoreCart[] = priced.map(({ store, cart, key, now }) => now ?? (cart?.status === "loading" ? settled.get(key) : undefined) ?? { store, total: 0, aisles: {} });
  const own = resolved[0];
  // Re-run only when a total or its split by aisle changes, not on every cart re-render: the memo
  // reads the carts back from the key, so the key is the whole dependency.
  const key = JSON.stringify(resolved);
  const advice = useMemo(
    () => advise({ feed, wallet: app.wallet, capUsage: app.capUsage, issuers, carts: JSON.parse(key) as StoreCart[], days: win.days, window: win.window, today: win.today, now, reported }),
    [feed, app.wallet, app.capUsage, issuers, key, win, now, reported],
  );
  return { advice, issuers, reported, feed, wallet: app.wallet, win, carts: resolved, capUsage: app.capUsage, pending: !own || own.total <= 0, stale: freshness(feed, now).stale };
}
