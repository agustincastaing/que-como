// "Cambiar de súper": every store, with the compared ones' totals and best promo day. A row says
// what its comparison is doing: the total (and how many products the store doesn't have), «Comparando…»
// with how far it got, why it failed (with «Probá de nuevo»), or «Comparar» for a store not compared yet.

import { Check } from "@/components/ui/icons";
import { View } from "react-native";
import Animated, { FadeIn, interpolateColor, LayoutAnimationConfig, ReduceMotion, useAnimatedStyle } from "react-native-reanimated";
import { clear, Sheet, T, Tappable, tapHaptic, useOncePerOpen, useSelect } from "@/components/ui";
import { track } from "@/lib/analytics";
import { setState } from "@/lib/app-state";
import { formatArs } from "@/lib/format";
import { siteFor } from "@/lib/stores";
import type { StoreId } from "@/lib/types";
import { DUR, EASE_STANDARD, HIT, makeStyles, useColors } from "@/theme";
import type { CompareRow } from "./useComparison";

interface Props {
  open: boolean;
  onClose: () => void;
  /** The tap that picks a store: the parent gives its one haptic (a tick, or the budget warning). */
  onPick: () => void;
  rows: CompareRow[];
  current: StoreId;
  cheapest: StoreId | null;
  /** "El más barato hoy", or "… de los que comparamos" when not every chain is compared. */
  cheapestLabel: string;
  /** The store's best promo day this week, if any. */
  promoLine: (id: StoreId) => string | null;
  onCompare: (id: StoreId) => void;
  onRetry: (id: StoreId) => void;
  /** Why this store can't be picked or compared from here (La Anónima without its postal code), if so. */
  unavailable?: (id: StoreId) => string | null;
  /** A tap on such a store: the parent takes the person where they can fix it. */
  onUnavailable?: (id: StoreId) => void;
}

/** «No tiene 2 productos»: its total counts our estimate for them. */
export function notFoundLabel(n: number) {
  return n > 0 ? `No tiene ${n} ${n === 1 ? "producto" : "productos"}` : null;
}

/**
 * A store that answered but found none of the list (Carrefour or ChangoMás in Bariloche, where online they only
 * sell their marketplace): its total would be all our estimate, so the row says so instead.
 */
const NONE_FOUND = "No tiene ninguno de la lista";
function foundNone(row: CompareRow) {
  const lines = row.cart?.data?.lines.length ?? 0;
  return row.state.kind === "priced" && lines > 0 && row.notFound === lines;
}

/** Coto's: the others ask for the account at the checkout. */
const LOGIN_FIRST = "Pide iniciar sesión para cargar el carrito.";

/** What a row says for screen readers after the name. */
function stateLabel(row: CompareRow) {
  const st = row.state;
  if (foundNone(row)) return NONE_FOUND;
  if (st.kind === "priced") return [formatArs(st.total), st.estimated ? "estimado" : null, notFoundLabel(row.notFound)].filter(Boolean).join(", ");
  if (st.kind === "loading") return "Comparando precios";
  if (st.kind === "failed") return st.reason;
  return "Sin comparar";
}

/** A total that arrives while the sheet is open fades in instead of popping over «Comparando…». */
const ARRIVE = FadeIn.duration(DUR.state).easing(EASE_STANDARD).reduceMotion(ReduceMotion.System);

export function StorePickerSheet({ open, onClose, onPick, rows, current, cheapest, cheapestLabel, promoLine, onCompare, onRetry, unavailable, onUnavailable }: Props) {
  const s = useStyles();
  // A second tap while the sheet slides away must not open the Súper step twice.
  const once = useOncePerOpen(open);
  return (
    <Sheet fit open={open} onClose={onClose} title="Elegí el súper">
      {/* What is already compared when the sheet opens just shows. */}
      <LayoutAnimationConfig skipEntering>
        <View accessibilityRole="radiogroup" accessibilityLabel="Supermercado" style={s.list}>
          {rows.map((row, i) => {
            const { meta, state } = row;
            const selected = meta.id === current;
            const isCheapest = cheapest === meta.id;
            const promo = promoLine(meta.id);
            const blocked = meta.id === current ? null : (unavailable?.(meta.id) ?? null);
            const action = blocked ? null : state.kind === "idle" ? "Comparar" : state.kind === "failed" ? "Probá de nuevo" : null;
            // Said before they switch to it, not once the list is on its way.
            const login = !blocked && siteFor(meta.id)?.needsLogin ? LOGIN_FIRST : null;
            const none = foundNone(row);
            const notFound = state.kind === "priced" ? (none ? NONE_FOUND : notFoundLabel(row.notFound)) : null;
            return (
              <View key={meta.id} style={[s.row, i > 0 && s.rowBorder]}>
                <Tappable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  accessibilityHint={selected ? undefined : blocked ? "Te lleva a poner tu código postal." : "Rearma la lista con sus productos y precios. Tu semana no cambia."}
                  accessibilityLabel={[meta.name, isCheapest ? cheapestLabel : "", blocked ?? stateLabel(row), login ?? "", promo ?? ""].filter(Boolean).join(", ")}
                  onPress={() => {
                    if (blocked) {
                      if (!once()) return;
                      tapHaptic();
                      onClose();
                      onUnavailable?.(meta.id);
                      return;
                    }
                    onPick();
                    if (meta.id !== current) track("Store Switched", { from: current, to: meta.id, source: "picker" });
                    setState({ store: meta.id });
                    onClose();
                  }}
                  style={s.pick}
                >
                  <Radio on={selected} />
                  <View style={s.name}>
                    <T weight="semibold">{meta.name}</T>
                    {isCheapest && (
                      <T v="meta" tone="albahaca" weight="medium">
                        {cheapestLabel}
                      </T>
                    )}
                    {state.kind === "loading" && state.of > 0 && (
                      <T v="meta" tone="muted" tabular>
                        Comparando: {state.done} de {state.of}
                      </T>
                    )}
                    {state.kind === "priced" && state.estimated && !none && (
                      <T v="meta" tone="muted">
                        Total estimado: faltan precios
                      </T>
                    )}
                    {!!notFound && (
                      <T v="meta" tone="muted">
                        {notFound}
                      </T>
                    )}
                    {!!blocked && (
                      <T v="meta" tone="muted">
                        {blocked}
                      </T>
                    )}
                    {!!login && (
                      <T v="meta" tone="muted">
                        {login}
                      </T>
                    )}
                    {state.kind === "failed" && !blocked && (
                      <T v="meta" tone="tomate" weight="medium">
                        {state.reason}
                      </T>
                    )}
                    {!!promo && (
                      <T v="meta" tone="muted">
                        {promo}
                      </T>
                    )}
                  </View>
                  {state.kind === "priced" && !blocked && !none ? (
                    <Animated.View key="total" entering={ARRIVE}>
                      <T weight="semibold" tabular>
                        {formatArs(state.total)}
                      </T>
                    </Animated.View>
                  ) : state.kind === "loading" && state.of === 0 ? (
                    <T v="bodySm" tone="muted">
                      Comparando…
                    </T>
                  ) : null}
                </Tappable>
                {action && (
                  <Tappable
                    accessibilityRole="button"
                    accessibilityLabel={action === "Comparar" ? `Comparar precios de ${meta.name}` : `Probá de nuevo con ${meta.name}`}
                    onPress={() => {
                      tapHaptic();
                      if (action === "Comparar") onCompare(meta.id);
                      else onRetry(meta.id);
                    }}
                    style={s.action}
                    hitSlop={4}
                  >
                    <T v="label" tone="accent">
                      {action}
                    </T>
                  </Tappable>
                )}
              </View>
            );
          })}
        </View>
      </LayoutAnimationConfig>
    </Sheet>
  );
}

/** The radio mark eases between stores (fill, edge and check), like OptionCard; no animation on open. */
function Radio({ on }: { on: boolean }) {
  const s = useStyles();
  const c = useColors();
  const sel = useSelect(on);
  const mark = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(sel.get(), [0, 1], [clear(c.cobalt), c.cobalt]),
    borderColor: interpolateColor(sel.get(), [0, 1], [c.lineStrong, c.cobalt]),
  }));
  const tick = useAnimatedStyle(() => ({ opacity: sel.get(), transform: [{ scale: 0.6 + 0.4 * sel.get() }] }));
  return (
    <Animated.View style={[s.radio, mark]}>
      <Animated.View style={tick}>
        <Check size={16} strokeWidth={3} color={c.onCobalt} />
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = makeStyles((c) => ({
  list: { marginTop: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowBorder: { borderTopWidth: 1, borderTopColor: c.line },
  pick: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingVertical: 8 },
  name: { flex: 1, minWidth: 0 },
  radio: { width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, borderColor: c.lineStrong, alignItems: "center", justifyContent: "center" },
  // Its label ends on the prices' right edge; the padding is touch area only.
  action: { minHeight: HIT, minWidth: HIT, paddingHorizontal: 8, marginRight: -8, alignItems: "center", justifyContent: "center" },
}));
