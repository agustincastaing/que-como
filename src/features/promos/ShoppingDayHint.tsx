// Semana: one line under the week's total, "Mañana hay promo con MODO ·
// Te devuelven hasta $ 21.800", that opens the promo's sum.
// Only with a fresh feed and an option without "si tenés…".

import { useState } from "react";
import { BadgePercent, ChevronRight } from "@/components/ui/icons";
import { View } from "react-native";
import { T, tapHaptic, Tappable } from "@/components/ui";
import type { AppState } from "@/lib/app-state";
import type { CartView } from "@/lib/cart-client";
import { formatArs } from "@/lib/format";
import { cap1, daysPhrase, payWith, pesosWords } from "@/lib/promos/copy";
import { bestDays, pickBest } from "@/lib/promos/engine";
import { makeStyles, radius, useColors } from "@/theme";
import { PromoSheet } from "./PromoSheet";
import { useShoppingAdvice } from "./useAdvice";

export function ShoppingDayHint({ app, cart }: { app: AppState; cart: CartView }) {
  const s = useStyles();
  const c = useColors();
  const sa = useShoppingAdvice(app, [{ store: app.store, cart }]);
  const [open, setOpen] = useState(false);
  const window = new Set(sa.win.window);
  const best = sa.pending || sa.advice.status !== "ok" ? null : pickBest(sa.advice.days, window, { sure: true, own: app.store });
  if (!best) {
    // Nothing to show any more (prices being asked again, the promo gone): its sheet doesn't come back open on its own later.
    if (open) setOpen(false);
    return null;
  }
  // A fact, not an order: Semana only knows the person's own store (named on the total right above), and Compras may
  // advise another one. Days worth the same are said together, today first, as the card in Compras does.
  const days = bestDays(sa.advice.days, window, best, sa.win.today);
  const shown = days.find((o) => o.day === sa.win.today) ?? days[0];
  const title = `${cap1(daysPhrase(days.map((o) => o.day), sa.win.today))} hay promo con ${payWith(shown.match, sa.issuers)}`;
  // The same figure as the card in Compras, to the peso.
  const how = `${shown.settlement === "reintegro" ? "Te devuelven" : "Ahorrás"} ${shown.upTo ? "hasta " : ""}`;
  return (
    <>
      <Tappable
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${how}${pesosWords(shown.savings)}`}
        accessibilityHint="Muestra la cuenta"
        onPress={() => {
          tapHaptic();
          setOpen(true);
        }}
        style={s.hint}
      >
        <BadgePercent size={22} color={c.accent} />
        <View style={s.fill}>
          <T v="bodySm" weight="semibold">
            {title}
          </T>
          <T v="bodySm" tone="muted" tabular>
            {how}
            {formatArs(shown.savings)}
          </T>
        </View>
        <ChevronRight size={18} color={c.accent} />
      </Tappable>
      {/* The promo itself, here: Compras may be showing another store's, or none (when another store saves more). */}
      <PromoSheet plan={open ? (sa.advice.days.find((d) => d.day === shown.day) ?? null) : null} option={shown} issuers={sa.issuers} ownStore={app.store} onClose={() => setOpen(false)} />
    </>
  );
}

const useStyles = makeStyles((c) => ({
  hint: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 8, paddingHorizontal: 14, paddingVertical: 12, minHeight: 56, borderRadius: radius.md, backgroundColor: c.accentTint },
  fill: { flex: 1 },
}));
