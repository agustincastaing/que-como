// The day worth a notification: «Hoy conviene comprar en Coto · Te devuelven hasta $ 9.000». Pure.
//
// It goes out with the app closed, so it only says what will still be true that morning: the person's own
// store and methods, no «si tenés…», a promo that runs that day in a feed that won't be stale yet, a saving
// worth interrupting for, and an amount only when the promo's cap is known. The feed rarely has two sources
// for a promo, so «alta» can't be asked for: `media` counts, as in the card of Compras.
// It shows on the lock screen: the store and the amount, never the bank, the wallet or the card.

import { formatArs } from "../format";
import type { BuyDay } from "../reminder-schedule";
import type { StoreId } from "../types";
import { dayDate } from "../calendar";
import { roughly, storeShort } from "./copy";
import { bestDays, type DayPlan, type Option, pickBest, riskThreshold } from "./engine";
import type { PromoFeed, UserWallet } from "./types";
import { STALE_AFTER_MS } from "./types";

/** The hour «Hoy conviene comprar» goes out. */
export const BUY_HOUR = 10;

/** Whether the amount can be promised: every promo in it has its cap, or says it has none. */
function capKnown(o: Option): boolean {
  return o.applied.every(({ promo }) => promo.confidence === "alta" || promo.caps.length > 0 || promo.conditions.some((c) => c.startsWith("Sin tope")));
}

/** What the wallet can pay with, to tell when it changed. */
export const walletKey = (w: UserWallet | null) => (w ? w.methods.map((m) => `${m.id}>${(m.via ?? []).join("+")}`).sort().join("|") : "");

export function buyDay({ days, store, wallet, feed, now = new Date() }: { days: readonly DayPlan[]; store: StoreId; wallet: UserWallet | null; feed: Pick<PromoFeed, "generatedAt" | "staleAfter">; now?: Date }): BuyDay | null {
  const until = Math.min(Date.parse(feed.generatedAt) + STALE_AFTER_MS, Date.parse(feed.staleAfter));
  const morning = (day: string) => dayDate(day).setHours(BUY_HOUR, 0, 0, 0);
  const window = new Set(days.map((d) => d.day).filter((d) => morning(d) > now.getTime() && morning(d) < until));
  const sure = days.map((d) => ({ ...d, options: d.options.filter((o) => o.store === store && !o.conditional && capKnown(o)) }));
  const best = pickBest(sure, window, { sure: true, store });
  if (!best || best.savings < riskThreshold(best.total)) return null;
  const same = bestDays(sure, window, best);
  const figure = `${best.settlement === "reintegro" ? "Te devuelven" : "Ahorrás"} hasta ${formatArs(roughly(best.savings))}.`;
  return {
    days: same.map((o) => o.day),
    // With several days worth the same, «hoy» would be a hurry that isn't there.
    ...(same.length > 1
      ? { title: `Descuento en ${storeShort(store)} esta semana`, body: `${figure} Tocá para ver qué días y con qué pagar.` }
      : { title: `Hoy conviene comprar en ${storeShort(store)}`, body: `${figure} Tocá para ver con qué pagar.` }),
    store,
    wallet: walletKey(wallet),
    promos: best.applied.map((a) => a.promo.id),
  };
}
