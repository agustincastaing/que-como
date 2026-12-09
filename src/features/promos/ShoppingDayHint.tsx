// Semana: one line under the week's total, "Comprá el martes en
// Coto · te devuelven hasta $ 21.800 con MODO", that leads to Compras.
// Only with a fresh feed and an option without "si tenés…".

import { router } from "expo-router";
import { BadgePercent, ChevronRight } from "@/components/ui/icons";
import { View } from "react-native";
import { T, Tappable } from "@/components/ui";
import type { AppState } from "@/lib/app-state";
import type { CartView } from "@/lib/cart-client";
import { formatArs } from "@/lib/format";
import { cap1, daysPhrase, methodPhrase, payWith, pesosWords, storeShort } from "@/lib/promos/copy";
import { bestDays, pickBest } from "@/lib/promos/engine";
import { makeStyles, radius, useColors } from "@/theme";
import { useShoppingAdvice } from "./useAdvice";

export function ShoppingDayHint({ app, cart }: { app: AppState; cart: CartView }) {
  const s = useStyles();
  const c = useColors();
  const sa = useShoppingAdvice(app, [{ store: app.store, cart }]);
  if (sa.pending || sa.advice.status !== "ok") return null;
  const best = pickBest(sa.advice.days, new Set(sa.win.window), { sure: true, own: app.store });
  if (!best) return null;
  // The store is on the total right above: named only when the promo is at another one.
  // The same day(s) as the card in Compras: days worth the same are said together, today first.
  const window = new Set(sa.win.window);
  // A fact, not an order: Semana only knows the person's own store, and Compras may advise another one.
  const title = `${cap1(daysPhrase(bestDays(sa.advice.days, window, best).map((o) => o.day), sa.win.today))} hay promo en ${storeShort(best.store)}`;
  // The same figure as the card in Compras, to the peso.
  const amount = best.savings;
  const how = `${best.settlement === "reintegro" ? "Te devuelven" : "Ahorrás"} ${best.upTo ? "hasta " : ""}`;
  return (
    <Tappable
      accessibilityRole="button"
      accessibilityLabel={`${title}: ${how}${pesosWords(amount)} ${methodPhrase(best.match, sa.issuers)}`}
      accessibilityHint="Abre Compras con la cuenta"
      onPress={() => router.navigate("/compras")}
      style={s.hint}
    >
      <BadgePercent size={22} color={c.accent} />
      <View style={s.fill}>
        <T v="bodySm" weight="semibold">
          {title}
        </T>
        <T v="bodySm" tone="muted" tabular>
          {how}
          {formatArs(amount)} con {payWith(best.match, sa.issuers)}
        </T>
      </View>
      <ChevronRight size={18} color={c.accent} />
    </Tappable>
  );
}

const useStyles = makeStyles((c) => ({
  hint: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 8, paddingHorizontal: 14, paddingVertical: 12, minHeight: 56, borderRadius: radius.md, backgroundColor: c.accentTint },
  fill: { flex: 1 },
}));
