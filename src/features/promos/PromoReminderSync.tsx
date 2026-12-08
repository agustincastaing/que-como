// Mounted once in the root layout: keeps the promo feed fresh (launch and
// foreground) and the promo reminders in the notification schedule: the one
// the person asked for ("Recordámelo…"), and the evening before the best day
// (20:00), which follows the same opt-in as the meal reminders. The evening
// one only goes out with confidence alta and a feed under 72 h. Its text is
// generic (no bank, card or amount): it shows on the lock screen.

import { useEffect, useEffectEvent } from "react";
import { type AppState, useAppState } from "@/lib/app-state";
import { useCart } from "@/lib/cart-client";
import { setExtraReminders } from "@/lib/notifications";
import { promoNotification } from "@/lib/promos/copy";
import { addDays, dayDate } from "@/lib/calendar";
import { pickBest } from "@/lib/promos/engine";
import { freshness } from "@/lib/promos/feed-schema";
import { usePromoFeedSync } from "@/lib/promos/feed";
import { usePromoLocal } from "@/lib/promos/local";
import { useShoppingAdvice } from "./useAdvice";

export function PromoReminderSync() {
  const app = useAppState();
  const local = usePromoLocal();
  usePromoFeedSync();

  const asked = local.reminder;
  useEffect(() => {
    // A reminder saved before the text turned generic named the bank and the amount: say it the new way.
    const copy = asked ? promoNotification(asked.title.startsWith("Hoy") ? "hoy" : "mañana") : null;
    setExtraReminders("promo-pedido", asked && copy ? [{ date: new Date(asked.date), title: copy.title, body: copy.body, url: asked.url }] : []);
  }, [asked]);

  const ready = !!app?.plan && !!app.profile && app.wallet?.status === "completo";
  useEffect(() => {
    if (!ready) setExtraReminders("promo-dia", []);
  }, [ready]);
  return ready ? <EveningBefore app={app!} askedAt={asked?.date ?? null} /> : null;
}

function EveningBefore({ app, askedAt }: { app: AppState; askedAt: string | null }) {
  const cart = useCart(app);
  const sa = useShoppingAdvice(app, [{ store: app.store, cart }]);
  const { advice, pending, feed, win } = sa;

  const fresh = freshness(feed);
  const best = !pending && advice.status === "ok" && !fresh.stale ? pickBest(advice.days, new Set(win.window), { strict: true, own: app.store }) : null;
  const at = best && best.day !== win.today ? dayDate(addDays(best.day, -1)) : null;
  at?.setHours(20, 0, 0, 0);
  const copy = best ? promoNotification("mañana") : null;
  // The same moment the person already asked for: one notification, not two.
  const duplicate = !!at && !!askedAt && Math.abs(new Date(askedAt).getTime() - at.getTime()) < 60_000;
  const key = at && copy && !duplicate ? `${at.getTime()}|${copy.title}|${copy.body}` : pending ? null : "";

  // `key` summarizes `at` and `copy`, which are new objects on every render: the effect follows the key only.
  const schedule = useEffectEvent((scheduled: boolean) => {
    setExtraReminders("promo-dia", scheduled && at && copy ? [{ date: at, title: copy.title, body: copy.body, url: "/compras" }] : []);
  });
  useEffect(() => {
    // While the cart loads (null), keep whatever was scheduled.
    if (key !== null) schedule(!!key);
  }, [key]);
  return null;
}
