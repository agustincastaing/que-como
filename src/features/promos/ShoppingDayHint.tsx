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
import { daysPhrase, methodPhrase, pesosWords, roughly, storeShort } from "@/lib/promos/copy";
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
  const title = `Comprá ${daysPhrase(bestDays(sa.advice.days, window, best).map((o) => o.day), sa.win.today)}${best.store === app.store ? "" : ` en ${storeShort(best.store)}`}`;
  // «Hasta» is an upper bound, said to the peso (as in Compras); «unos» is rounded down.
  const amount = best.upTo ? best.savings : roughly(best.savings);
  const how = `${best.settlement === "reintegro" ? "te devuelven" : "ahorrás"} ${best.upTo ? "hasta" : "unos"} `;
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
          {formatArs(amount)} {methodPhrase(best.match, sa.issuers)}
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
