// The day worth a notification: «Hoy conviene comprar en Coto · Te devuelven hasta $ 9.000». Pure.
//
// It goes out with the app closed, so it only says what will still be true that morning: the person's own
// store and methods, no «si tenés…», a promo that runs that day and was read from its source under 72 h
// before, a saving worth interrupting for, and an amount only when the promo's cap is known. The feed rarely has two sources
// for a promo, so «alta» can't be asked for: `media` counts, as in the card of Compras.
// It shows on the lock screen: the store and the amount, never the bank, the wallet or the card.

import { formatArs } from "../format";
import { type BuyDay, worthShopping } from "../reminder-schedule";
import type { Plan, StoreId } from "../types";
import { dayDate } from "../calendar";
import { roughly, storeShort } from "./copy";
import { bestDays, type DayPlan, type Option, pickBest, riskThreshold } from "./engine";
import type { CapUsage, Promo, PromoFeed, UserWallet } from "./types";
import { STALE_AFTER_MS } from "./types";

/** The hour «Hoy conviene comprar» goes out. */
export const BUY_HOUR = 10;

/** Whether the amount can be promised: every promo in it has its cap, or says it has none. */
function capKnown(o: Option): boolean {
  return o.applied.every(({ promo }) => promo.confidence === "alta" || promo.caps.length > 0 || promo.conditions.some((c) => c.startsWith("Sin tope")));
}

/** What the person can pay with and has left of each cap, to tell when it changed. */
export const walletKey = (w: UserWallet | null, capUsage: readonly CapUsage[] = []) =>
  [...(w?.methods ?? []).map((m) => `${m.id}>${(m.via ?? []).join("+")}`).sort(), ...capUsage.map((u) => `${u.key}=${u.origin}:${u.used}`).sort()].join("|");

/** A promo and the terms the amount came from: the feed may correct them. */
export const promoKey = (p: Promo) => JSON.stringify([p.id, p.minPurchase ?? 0, p.caps, p.weekdays, p.validTo]);

/**
 * Until when a promo can be announced. A source that fails keeps its last good promos under a new
 * `generatedAt`, so the feed being fresh doesn't mean the promo is.
 */
const readUntil = (p: Promo) => Math.max(0, ...p.sources.map((s) => Date.parse(s.fetchedAt)).filter(Number.isFinite)) + STALE_AFTER_MS;

export interface BuyDayInput {
  days: readonly DayPlan[];
  plan: Plan;
  store: StoreId;
  wallet: UserWallet | null;
  capUsage?: readonly CapUsage[];
  feed: Pick<PromoFeed, "generatedAt" | "staleAfter">;
  now?: Date;
}

export function buyDay({ days, plan, store, wallet, capUsage, feed, now = new Date() }: BuyDayInput): BuyDay | null {
  const until = Math.min(Date.parse(feed.generatedAt) + STALE_AFTER_MS, Date.parse(feed.staleAfter));
  const morning = (day: string) => dayDate(day).setHours(BUY_HOUR, 0, 0, 0);
  // The best of all the days left to shop, as the card says it, even one too far to announce yet: sending
  // the person to a worse day would spend the week's only one.
  const window = new Set(days.map((d) => d.day).filter((d) => morning(d) > now.getTime() && worthShopping(plan, d)));
  const sure = days.map((d) => ({ ...d, options: d.options.filter((o) => o.store === store && !o.conditional && capKnown(o)) }));
  const best = pickBest(sure, window, { sure: true, store });
  if (!best || best.savings < riskThreshold(best.total)) return null;
  const same = bestDays(sure, window, best).filter((o) => morning(o.day) < Math.min(until, ...o.applied.map((a) => readUntil(a.promo))));
  if (!same.length) return null;
  // A cap by month or week may be used up already, and only the person knows.
  const figure = `${best.settlement === "reintegro" ? "Te devuelven" : "Ahorrás"} hasta ${formatArs(roughly(best.savings))}${best.upTo ? " si te queda tope" : ""}.`;
  return {
    days: same.map((o) => o.day),
    // With several days worth the same, «hoy» would be a hurry that isn't there.
    ...(same.length > 1
      ? { title: `Descuento en ${storeShort(store)} esta semana`, body: `${figure} Tocá para ver qué días y con qué pagar.` }
      : { title: `Hoy conviene comprar en ${storeShort(store)}`, body: `${figure} Tocá para ver con qué pagar.` }),
    store,
    wallet: walletKey(wallet, capUsage),
    promos: best.applied.map((a) => promoKey(a.promo)),
  };
}
