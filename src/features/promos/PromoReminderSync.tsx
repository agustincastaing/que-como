// Mounted once in the root layout: keeps the promo feed fresh (launch and
// foreground) and tells the reminders what the promos bring: the one the
// person asked for ("Recordámelo…"), and the best day to shop (promos/buy-day.ts),
// which follows the same opt-in as the rest.

import { useEffect, useEffectEvent } from "react";
import { type AppState, useAppState } from "@/lib/app-state";
import { useCart } from "@/lib/cart-client";
import { type BuyState, setAskedReminder, setBuyDay } from "@/lib/notifications";
import { buyDay, promoKey, walletKey } from "@/lib/promos/buy-day";
import { promoNotification } from "@/lib/promos/copy";
import { usePromoFeedSync } from "@/lib/promos/feed";
import { usePromoLocal } from "@/lib/promos/local";
import type { BuyDay } from "@/lib/reminder-schedule";
import { useNow } from "@/lib/use-now";
import { useShoppingAdvice } from "./useAdvice";

export function PromoReminderSync() {
  const app = useAppState();
  const local = usePromoLocal();
  usePromoFeedSync();

  const asked = local.reminder;
  useEffect(() => {
    // A reminder saved before the text turned generic named the bank and the amount: say it the new way.
    const copy = asked ? promoNotification(asked.title.startsWith("Hoy") ? "hoy" : "mañana") : null;
    setAskedReminder(asked && copy ? { date: new Date(asked.date), title: copy.title, body: copy.body, url: asked.url } : null);
  }, [asked]);

  const hydrated = !!app;
  const ready = !!app?.plan && !!app.profile && app.wallet?.status === "completo";
  useEffect(() => {
    if (hydrated && !ready) setBuyDay({ status: "ready", buy: null });
  }, [hydrated, ready]);
  return ready ? <BestDay app={app!} /> : null;
}

function BestDay({ app }: { app: AppState }) {
  const cart = useCart(app);
  const now = useNow();
  const { advice, pending, feed, reported, capUsage } = useShoppingAdvice(app, [{ store: app.store, cart }]);
  const wallet = walletKey(app.wallet, capUsage);
  const live = new Set(feed.promos.filter((p) => !reported.has(p.id)).map(promoKey));

  const holds = (b: BuyDay) => b.store === app.store && b.wallet === wallet && b.promos.every((k) => live.has(k));
  const state: BuyState = pending
    ? { status: "pending", key: `${app.store}|${wallet}|${feed.generatedAt}|${[...reported].join()}`, holds }
    : { status: "ready", buy: buyDay({ days: advice.days, plan: app.plan!, store: app.store, wallet: app.wallet, capUsage, feed, now }) };

  // `state` is a new object on every render: the effect follows what it says.
  const key = state.status === "pending" ? state.key : JSON.stringify(state.buy);
  const tell = useEffectEvent(() => setBuyDay(state));
  useEffect(() => tell(), [key, state.status]);
  return null;
}
