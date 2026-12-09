// The top of Compras: the week and store, the total against the budget, how it compares with the
// other stores, and the way to another store.

import { Check, ChevronDown, ChevronRight, Share as ShareIcon, TriangleAlert } from "@/components/ui/icons";
import { View } from "react-native";
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig, ReduceMotion } from "react-native-reanimated";
import { Doodle, IconButton, Joined, JOIN_GAP, RollingNumber, Skeleton, T, Tappable } from "@/components/ui";
import { dayDate, MONTH_SHORT } from "@/lib/calendar";
import { plural } from "@/lib/derive";
import { formatArs } from "@/lib/format";
import { DUR, EASE_STANDARD, HIT, makeStyles, radius, useColors } from "@/theme";

// The skeleton hands over to the figure with a short crossfade (the outgoing one stays in place while it fades).
const SHOW = FadeIn.duration(DUR.state).easing(EASE_STANDARD).reduceMotion(ReduceMotion.System);
const STORE_SLOP = { left: 10, right: 16 };
const HIDE = FadeOut.duration(DUR.press).easing(EASE_STANDARD).reduceMotion(ReduceMotion.System);

interface Props {
  startDate: string;
  storeName: string;
  short: string;
  total: number;
  /** Every price is the store's, current (else part of the total is our estimate: "estimado"). */
  isLive: boolean;
  /** The whole list is (re)loading. */
  loading: boolean;
  /** Showing answers that may be out of date. */
  stale: boolean;
  products: number;
  /** Products the store doesn't have, counted at our estimate. */
  estimated: number;
  budget: number | null;
  /** What another store saves, when one does: the one line under the total that also opens the stores. */
  storeLink: string | null;
  /** The comparison's result when this store is the cheapest, or that it is still running. */
  compareLine: { kind: "cheapest" | "pending"; text: string } | null;
  onShare: () => void;
  onStores: () => void;
}

function weekLabel(startDate: string) {
  const d = dayDate(startDate);
  return `Semana del ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
}

export function CartSummary({ startDate, storeName, short, total, isLive, loading, stale, products, estimated, budget, storeLink, compareLine, onShare, onStores }: Props) {
  const s = useStyles();
  const c = useColors();
  const over = budget !== null && total > budget;
  return (
    <>
      <View style={s.titleRow}>
        <View style={s.title}>
          <T v="headline" accessibilityRole="header">
            Compras
          </T>
          <T v="bodySm" tone="muted" style={s.subtitle}>
            {weekLabel(startDate)}
          </T>
        </View>
        <IconButton label="Compartir lista" onPress={onShare}>
          <ShareIcon size={20} color={c.ink} />
        </IconButton>
      </View>

      <View style={s.card}>
        <View style={s.doodle} pointerEvents="none">
          <Doodle name="changuito" size={84} />
        </View>
        <View style={s.labelRow}>
          <T v="bodySm" tone="muted">
            Total en
          </T>
          {/* The store's name is the way to another store: underlined, with the chevron of a picker. Body type, not
              the caps of a heading (those aren't tappable anywhere else). */}
          <Tappable accessibilityRole="button" accessibilityLabel={`Súper: ${storeName}`} accessibilityHint="Elegí otro supermercado" onPress={onStores} style={s.store} hitSlop={STORE_SLOP}>
            <T v="bodySm" weight="semibold" style={s.underline}>
              {short}
            </T>
            <ChevronDown size={16} strokeWidth={2.25} color={c.ink} />
          </Tappable>
          {!loading && !isLive && (
            <T v="bodySm" tone="muted">
              · estimado
            </T>
          )}
        </View>
        <View style={s.totalBox} accessibilityLiveRegion="polite">
          {/* Whatever is there when Compras opens just shows; only a later swap crossfades. */}
          <LayoutAnimationConfig skipEntering skipExiting>
            {loading && !stale ? (
              <Animated.View key="skeleton" entering={SHOW} exiting={HIDE} accessible accessibilityLabel="Calculando el total">
                <Skeleton width={176} height={40} />
              </Animated.View>
            ) : (
              <Animated.View key="total" entering={SHOW} exiting={HIDE}>
                {/* Ticking a row, a quantity or another store: the digits roll to the new total. */}
                <RollingNumber text={formatArs(total)} weight="bold" style={s.total} accessibilityLabel={`Total ${formatArs(total)}`} />
              </Animated.View>
            )}
          </LayoutAnimationConfig>
        </View>
        <View style={s.budgetRow}>
          {loading ? (
            <T v="bodySm" tone="muted">
              Actualizando precios…
            </T>
          ) : (
            <>
              <T v="bodySm" tone="muted">
                {plural(products, "producto", "productos")}
              </T>
              {estimated > 0 && (
                <Joined>
                  <T v="bodySm" tone="muted">
                    {estimated === 1 ? "1 estimado" : `${estimated} estimados`}
                  </T>
                </Joined>
              )}
              {budget !== null && (
                <Joined>
                  {over ? (
                    <View style={s.inline} accessible accessibilityLabel={`te pasás ${formatArs(total - budget)}`}>
                      <TriangleAlert size={14} color={c.tomateInk} />
                      <T v="bodySm" tone="tomate" weight="semibold">
                        te pasás
                      </T>
                      <RollingNumber v="bodySm" tone="tomate" weight="semibold" text={formatArs(total - budget)} />
                    </View>
                  ) : (
                    <View style={s.inline} accessible accessibilityLabel={`te sobran ${formatArs(budget - total)}`}>
                      <T v="bodySm" tone="muted">
                        te sobran
                      </T>
                      <RollingNumber v="bodySm" tone="muted" text={formatArs(budget - total)} />
                    </View>
                  )}
                </Joined>
              )}
            </>
          )}
        </View>
        {!loading && compareLine?.kind === "cheapest" && (
          <View style={s.compareRow} accessibilityLiveRegion="polite">
            <View style={s.compareIcon}>
              <Check size={16} strokeWidth={2.5} color={c.albahacaInk} />
            </View>
            <T v="bodySm" tone="albahaca" weight="semibold" tabular style={s.compareText}>
              {compareLine.text}
            </T>
          </View>
        )}
        {!loading && compareLine?.kind === "pending" && (
          <T v="bodySm" tone="faint" style={s.compare}>
            {compareLine.text}
          </T>
        )}
        {storeLink ? (
          <Tappable accessibilityRole="button" accessibilityHint="Elegí otro supermercado" onPress={onStores} style={s.storeLink} hitSlop={4}>
            <T v="bodySm" tone="accent" weight="semibold">
              {storeLink}
            </T>
            <ChevronRight size={16} color={c.accent} />
          </Tappable>
        ) : (
          <View style={s.cardEnd} />
        )}
      </View>
    </>
  );
}

const useStyles = makeStyles((c) => ({
  titleRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  title: { flex: 1, minWidth: 0 },
  subtitle: { marginTop: 4 },
  card: { marginTop: 20, borderRadius: radius.lg, backgroundColor: c.enamelSunken, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 6, overflow: "hidden" },
  doodle: { position: "absolute", top: 8, right: 12 },
  // Clear of the doodle on the right, and above the figure's box so the name's touch area isn't covered by it.
  labelRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 5, marginRight: 92, zIndex: 1 },
  // 44pt of touch height in the layout itself (padding, taken back by the margin).
  store: { flexDirection: "row", alignItems: "center", gap: 2, paddingVertical: 12, marginVertical: -12 },
  underline: { textDecorationLine: "underline" },
  // Without the link row (it brings its own touch height), the card closes with its top padding.
  cardEnd: { height: 10 },
  totalBox: { marginTop: 6, minHeight: HIT, justifyContent: "center" },
  total: { fontSize: 44, lineHeight: 46, letterSpacing: -1.76 },
  budgetRow: { marginTop: 10, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: JOIN_GAP },
  // Wraps at the largest text sizes: the figure drops under «te pasás» rather than overflowing.
  inline: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 4 },
  compare: { marginTop: 6 },
  compareRow: { marginTop: 6, flexDirection: "row", alignItems: "flex-start", gap: 6 },
  compareIcon: { marginTop: 3 },
  compareText: { flexShrink: 1 },
  storeLink: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: HIT, alignSelf: "flex-start", marginLeft: -4, paddingHorizontal: 4 },
}));
