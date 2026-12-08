// "¿Cuándo arrancamos?" (docs/PROMOS.md §3): when the best day to shop is a few
// days away, offer to start the week the day after it, so everything is
// bought fresh on the promo day. Only for a week that starts from nothing (the
// first one, or after the last one ended): a week that follows another keeps
// its start, so no day is ever left without a plan.
//
// There's no store cart yet, so the totals are the catalog estimates of the
// plan we'd build; the sheet says "unos" and Compras has the exact figures.

import { ingredientsById } from "@/lib/catalog";
import { dayDate, dayRange, promoDay } from "@/lib/calendar";
import { type Option, pickBest, planDays, riskThreshold, type StoreCart } from "@/lib/promos/engine";
import { getPromoFeed, issuerMap } from "@/lib/promos/feed";
import { freshness } from "@/lib/promos/feed-schema";
import { getPromoLocal } from "@/lib/promos/local";
import type { Issuer, PromoFeed, UserWallet } from "@/lib/promos/types";
import type { CartLineEstimate, StoreId } from "@/lib/types";

export interface StartSuggestion {
  /** The best day to shop (a day after today). */
  best: Option;
  /** Buying today instead: the best option today, if any. */
  today: Option | null;
  /** First day of the week if the person takes it. */
  start: Date;
  total: number;
}

/** How far ahead to look ("en los próximos días"). */
const LOOK_AHEAD = 4;

export function estimateCart(store: StoreId, estimate: CartLineEstimate[]): StoreCart {
  const aisles: StoreCart["aisles"] = {};
  let total = 0;
  for (const l of estimate) {
    const aisle = ingredientsById.get(l.ingredientId)?.category ?? "almacen";
    aisles[aisle] = (aisles[aisle] ?? 0) + l.estCost;
    total += l.estCost;
  }
  return { store, total, aisles };
}

export function suggestStart({
  feed,
  wallet,
  issuers,
  reported,
  cart,
  now = new Date(),
}: {
  feed: PromoFeed;
  wallet: UserWallet | null;
  issuers: ReadonlyMap<string, Issuer>;
  reported: ReadonlySet<string>;
  cart: StoreCart;
  now?: Date;
}): StartSuggestion | null {
  if (!wallet || wallet.status !== "completo" || freshness(feed, now).stale || !(cart.total > 0)) return null;
  const today = promoDay(now);
  const days = dayRange(today, LOOK_AHEAD + 1);
  const planned = planDays({ promos: feed.promos, issuers, wallet, capUsage: [], carts: [cart], days, today, reported });
  // Only what can be promised: confidence alta, no "si tenés…".
  const best = pickBest(planned, new Set(days.slice(1)), { strict: true });
  if (!best) return null;
  const todayBest = pickBest(planned, new Set([today]), {});
  if ((todayBest?.net ?? cart.total) - best.net < riskThreshold(cart.total)) return null;
  const start = dayDate(best.day);
  start.setDate(start.getDate() + 1);
  return { best, today: todayBest, start, total: cart.total };
}

export interface StartOffer {
  suggestion: StartSuggestion;
  issuers: ReadonlyMap<string, Issuer>;
}

/**
 * The offer for a week that starts from nothing, from the feed we have and the
 * plan `week` would build (wallet, store and estimate; it gets the feed's
 * issuers). Null when there's nothing to offer, or when working it out failed:
 * that is logged under `where` and the week just starts today.
 */
export function offerStart(where: string, week: (issuers: ReadonlyMap<string, Issuer>) => { wallet: UserWallet | null; store: StoreId; estimate: CartLineEstimate[] }): StartOffer | null {
  try {
    const feed = getPromoFeed().feed;
    const issuers = issuerMap(feed);
    const { wallet, store, estimate } = week(issuers);
    const suggestion = suggestStart({ feed, wallet, issuers, reported: new Set(getPromoLocal().reported), cart: estimateCart(store, estimate) });
    return suggestion ? { suggestion, issuers } : null;
  } catch (e) {
    console.warn(`[${where}] no pudimos calcular el mejor día`, e);
    return null;
  }
}
