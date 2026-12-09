// Semana's money line: what the week costs at the user's store, against the budget.

import { router } from "expo-router";
import { ChevronRight, TriangleAlert } from "@/components/ui/icons";
import { type ReactNode, useEffect, useState } from "react";
import { View } from "react-native";
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { clear, RollingNumber, T, Tappable } from "@/components/ui";
import type { CartView } from "@/lib/cart-client";
import { formatArs } from "@/lib/format";
import { makeStyles, useColors } from "@/theme";
import { weekTotalText } from "./money";

/**
 * One quiet line: what the week costs at the user's store, tappable to the cart. The same figure as
 * Compras, from the same cart (useCart): no number of its own held back while prices load, which is
 * how the two screens came to disagree after a swap or a budget change. While part of it is our
 * estimate (prices still coming in, or the store failed on some) it says so: «$ 52.700 en Coto Digital ·
 * estimado»; products the store doesn't carry, too (weekTotalText). A re-price dims it; "Actualizando…" only stands in when there is no number
 * yet, and only after a beat (a cached answer lands within a frame or two and must not flash it).
 */
/** `partial`: the budget is this short week's share of the weekly one, so the gap says what it's out of. */
export function WeekTotal({ cart, budget, storeName, partial }: { cart: CartView; budget: number | null; storeName: string; partial?: boolean }) {
  const s = useStyles();
  const c = useColors();
  const loading = cart.status === "loading";
  const waiting = useAfter(loading && !cart.isLive, 400);
  const { amount, note } = weekTotalText(cart, storeName);
  const total = cart.total;
  // "Lo más barato posible" (budget null) has no cap to be over or under.
  const over = budget !== null && total > budget;
  const gap = budget === null ? null : formatArs(Math.abs(total - budget));
  const of = partial && budget !== null ? ` de ${formatArs(budget)}` : "";
  const versus = gap === null ? null : over ? `te pasás ${gap}${of}` : `te sobran ${gap}${of}`;
  // The figures roll when a swap or a fresh price moves them (never on mount): the words around them don't.
  const figure = formatArs(total);
  const where = amount.slice(figure.length);
  const label = waiting ? `Actualizando precios de ${storeName}…` : [amount, note, versus].filter(Boolean).join(", ");

  const dim = useSharedValue(1);
  useEffect(() => {
    dim.set(withTiming(loading && cart.isLive ? 0.5 : 1, { duration: 220, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.System }));
  }, [loading, cart.isLive, dim]);
  const dimStyle = useAnimatedStyle(() => ({ opacity: dim.get() }));

  return (
    <Tappable
      onPress={() => router.navigate("/compras")}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Abre la lista de compras"
      accessibilityLiveRegion="polite"
      style={s.total}
      feedback={{ bg: [clear(c.enamelSunken), c.enamelSunken] }}
    >
      <Animated.View style={[s.totalText, dimStyle]}>
        {waiting ? (
          <T v="bodySm" tone="muted" weight="medium">
            Actualizando precios de {storeName}…
          </T>
        ) : (
          <>
            {amount.startsWith(figure) ? (
              <View style={s.inlineRow}>
                <RollingNumber text={figure} v="bodySm" weight="medium" />
                {!!where && (
                  <T v="bodySm" weight="medium" style={s.shrink}>
                    {where.trim()}
                  </T>
                )}
              </View>
            ) : (
              <T v="bodySm" weight="medium" tabular>
                {amount}
              </T>
            )}
            {!!note && (
              <Wrapped>
                <T v="bodySm" tone="faint">
                  {note}
                </T>
              </Wrapped>
            )}
            {gap === null ? null : (
              <Wrapped>
                {over ? (
                  <View style={s.inlineRow}>
                    <TriangleAlert size={15} color={c.tomateInk} />
                    <T v="bodySm" tone="tomate" weight="medium">
                      te pasás
                    </T>
                    <RollingNumber text={gap} v="bodySm" tone="tomate" weight="medium" />
                    {of ? (
                      <T v="bodySm" tone="faint">
                        {of.trim()}
                      </T>
                    ) : null}
                  </View>
                ) : (
                  <View style={s.inlineRow}>
                    <T v="bodySm" tone="muted" weight="medium">
                      te sobran
                    </T>
                    <RollingNumber text={gap} v="bodySm" tone="muted" weight="medium" />
                    {of ? (
                      <T v="bodySm" tone="faint">
                        {of.trim()}
                      </T>
                    ) : null}
                  </View>
                )}
              </Wrapped>
            )}
          </>
        )}
      </Animated.View>
      <ChevronRight size={16} color={c.inkFaint} />
    </Tappable>
  );
}

/**
 * A piece of the line after the figure, with the «·» that joins it to the one before. The dot sits in the
 * gap (it takes no room), and goes away when the piece wraps to a line of its own: no dot left hanging
 * at either end of a line.
 */
function Wrapped({ children }: { children: ReactNode }) {
  const s = useStyles();
  const [first, setFirst] = useState(false);
  return (
    <View style={s.piece} onLayout={(e) => setFirst(e.nativeEvent.layout.x < 1)}>
      {!first && (
        <T v="bodySm" tone="faint" style={s.dot} accessible={false}>
          ·
        </T>
      )}
      {children}
    </View>
  );
}

/** True once `on` has held for `ms`; false the moment it drops. */
function useAfter(on: boolean, ms: number) {
  const [done, setDone] = useState(false);
  // Dropping resets it right away (during render), so the next time starts the wait again.
  if (!on && done) setDone(false);
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => setDone(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on && done;
}

const useStyles = makeStyles(() => ({
  total: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, marginTop: 8, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 10 },
  totalText: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 14 },
  piece: { flexShrink: 1 },
  dot: { position: "absolute", left: -10, top: 0 },
  inlineRow: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 },
  shrink: { flexShrink: 1 },
}));
