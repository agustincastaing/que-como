// 3 · Presupuesto.

import Slider from "@react-native-community/slider";
import { useEffect, useMemo, useRef, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { RollingNumber, Segmented, softHaptic, T } from "@/components/ui";
import { budgetScale, cheapestPlanCost, mealsPhrase, totalEatenPortions } from "@/lib/derive";
import { formatArs, formatNumber } from "@/lib/format";
import type { Profile } from "@/lib/types";
import { DUR, EASE_STANDARD, font, makeStyles, type, useColors } from "@/theme";
import { fullWeekProfile, perWeek } from "../draft";
import { crossesNotch } from "../notch";
import { fadeIn, type StepProps } from "./shared";

/** At most one slider notch in the hand per this many ms. */
const NOTCH_EVERY_MS = 45;

const CAPS = [
  { id: "barato", label: "Más barato" },
  { id: "medida", label: "A medida" },
  { id: "sin", label: "Sin tope" },
] as const;

export function PresupuestoStep({ d, set, editing, table }: StepProps) {
  const s = useStyles();
  const c = useColors();
  // The scale only depends on the household and its restrictions, not on the
  // slider's position: keep the (heavy) cheapest-plan search out of every drag tick.
  const scaleKey = JSON.stringify({ ...fullWeekProfile(d), budgetWeekly: 0, cheapest: false });
  const scale = useMemo(() => {
    const p = JSON.parse(scaleKey) as Profile;
    return budgetScale(p, cheapestPlanCost(p));
  }, [scaleKey]);
  // Same rule as resolveBudget() in draft.ts, against the memoized scale.
  const budget = d.cheapest ? scale.min : d.noCap ? scale.max : !d.budgetTouched ? scale.normal : Math.min(scale.max, Math.max(scale.min, d.budgetWeekly));
  const portions = totalEatenPortions(fullWeekProfile(d));
  const free = !!d.cheapest || !!d.noCap;
  const tight = !free && budget < scale.ajustado;
  // The value that last ticked during this drag (null between drags: the rendered value stands in).
  const lastNotch = useRef<number | null>(null);
  const lastNotchAt = useRef(0);
  // The price and "Lo más barato" / "Sin tope" crossfade, but only once the person switched: not as the step opens.
  const mode = d.cheapest ? "cheapest" : d.noCap ? "noCap" : "price";
  const [firstMode] = useState(mode);
  const [switched, setSwitched] = useState(false);
  if (!switched && mode !== firstMode) setSwitched(true);
  const swapIn = switched ? FIGURE_IN : undefined;
  const swapOut = switched ? FIGURE_OUT : undefined;

  return (
    <View>
      <View accessibilityLiveRegion="polite" style={s.alignItemsCenter}>
        {/* Fixed height: swapping the price (72pt line) for "Lo más barato" (52pt) must not move the slider. */}
        <View style={s.figureBox}>
          {/* Keyed by what it shows, not by the figure: dragging rolls the digits, switching crossfades. The old
              one fades out where it stood (out of the layout), so the two never stack. */}
          {free ? (
            <Animated.View key={mode} entering={swapIn} exiting={swapOut}>
              <T v="priceXl" tone="faint" center numberOfLines={1} adjustsFontSizeToFit style={s.freeFigure}>
                {d.cheapest ? "Lo más barato" : "Sin tope"}
              </T>
            </Animated.View>
          ) : (
            <Animated.View key="price" entering={swapIn} exiting={swapOut}>
              <FitFigure text={formatArs(budget)} />
            </Animated.View>
          )}
        </View>
        {d.noCap ? (
          <T tone="muted" center style={s.marginTop8}>
            Elegimos lo mejor sin mirar el precio
          </T>
        ) : (
          // A row, not one sentence: the per-portion figure rolls, and a rolling figure can't sit inside a Text.
          <View style={s.perPortion} accessible accessibilityLabel={`${d.cheapest ? "Armamos la semana más barata posible" : "por semana"}, unos ${formatArs(budget / portions)} por porción`}>
            <T tone="muted" center>
              unos
            </T>
            <RollingNumber text={formatArs(budget / portions)} weight="semibold" />
            <T tone="muted" center>
              por porción
            </T>
          </View>
        )}
        {/* A first week cut short by today: its share of the weekly budget, so "te sobran" adds up later. */}
        {!free && perWeek(d) > d.days && (
          <T v="meta" tone="faint" center style={s.marginTop8}>
            {editing ? "Esta semana" : "Esta primera semana"} {d.days === 1 && d.meals.length === 1 ? "es" : "son"} {mealsPhrase(d)}: unos {formatArs(Math.round((budget * d.days) / perWeek(d) / 100) * 100)}.
          </T>
        )}
      </View>

      <Slider
        style={s.slider}
        minimumValue={scale.min}
        maximumValue={scale.max}
        step={scale.step}
        value={budget}
        disabled={free}
        minimumTrackTintColor={free ? c.line : c.cobalt}
        maximumTrackTintColor={c.enamelSunken}
        thumbTintColor={free ? c.lineStrong : c.cobalt}
        tapToSeek
        accessibilityLabel="Presupuesto semanal"
        accessibilityValue={{ text: d.cheapest ? "Lo más barato" : d.noCap ? "Sin tope" : `${formatNumber(budget)} pesos por semana` }}
        onValueChange={(v) => {
          // One soft notch per new step under the finger: the drag feels stepped, like the price it moves.
          if (crossesNotch(lastNotch.current ?? budget, v, scale.min, scale.max)) {
            lastNotch.current = v;
            // A fast drag crosses a step per frame: capped, so it stays notches and never a buzz.
            const t = Date.now();
            if (t - lastNotchAt.current >= NOTCH_EVERY_MS) {
              lastNotchAt.current = t;
              softHaptic();
            }
          }
          if (v !== budget) set({ budgetWeekly: v, budgetTouched: true });
        }}
        onSlidingComplete={() => {
          lastNotch.current = null;
        }}
      />
      <View style={s.scaleEnds} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <T v="meta" tone="faint" tabular>
          {formatArs(scale.min)}
        </T>
        <T v="meta" tone="faint" tabular>
          {formatArs(scale.max)}
        </T>
      </View>

      {/* Reserved room: the message flips while the thumb is being dragged, and the slider must not move under the finger. */}
      <View style={table ? s.minHeight12 : s.minHeight20}>
        {tight && (
          <Animated.View entering={fadeIn}>
            <T v="bodySm" tone="yema" center style={table ? s.marginTop8 : s.marginTop20}>
              Con este monto, menos variedad.
            </T>
          </Animated.View>
        )}
      </View>

      <View style={s.marginTop8}>
        <Segmented
          label="Tope de la semana"
          value={d.cheapest ? "barato" : d.noCap ? "sin" : "medida"}
          options={[...CAPS]}
          onChange={(cap) => set({ cheapest: cap === "barato", noCap: cap === "sin" })}
        />
      </View>
      {/* Reserved line, like the one above. */}
      <T v="label" tone="muted" weight="regular" center style={s.capNote}>
        {d.cheapest ? "Los platos más baratos, sin repetir" : " "}
      </T>
    </View>
  );
}

const FIGURE_IN = FadeIn.duration(DUR.state).easing(EASE_STANDARD).reduceMotion(ReduceMotion.System);
const FIGURE_OUT = FadeOut.duration(160).easing(EASE_STANDARD).reduceMotion(ReduceMotion.System);
/** The figure's text size never grows past 1.2× (the same cap the plain Text had): it would push the slider. */
const MAX_SCALE = 1.2;

/**
 * The big budget as a RollingNumber that fits its box like `adjustsFontSizeToFit` did: an invisible copy
 * measures the figure's natural width, and the rolling one is scaled down to the box (a transform, eased
 * when the figure gains or loses a digit). The digits roll on the UI thread; nothing runs per frame in JS.
 */
function FitFigure({ text }: { text: string }) {
  const s = useStyles();
  const { fontScale } = useWindowDimensions();
  // T lets text grow up to 1.6×; this size lands on the 1.2× cap at any setting.
  const size = (type.priceXl.fontSize * Math.min(fontScale, MAX_SCALE)) / Math.min(fontScale, 1.6);
  const textStyle = { fontSize: size, lineHeight: size };
  const [box, setBox] = useState(0);
  const [natural, setNatural] = useState(0);
  const fit = box && natural > box ? box / natural : 1;
  const k = useSharedValue(fit);
  const measured = box > 0 && natural > 0;
  // The first fit (the step opening) is set, not animated; later ones (a digit more or less) ease.
  const settled = useRef(false);
  useEffect(() => {
    if (!measured) return;
    k.set(settled.current ? withTiming(fit, { duration: DUR.state, easing: EASE_STANDARD, reduceMotion: ReduceMotion.System }) : fit);
    settled.current = true;
  }, [fit, measured, k]);
  const scaled = useAnimatedStyle(() => ({ transform: [{ scale: k.get() }] }));
  return (
    <View style={s.fitBox} onLayout={(e) => setBox(e.nativeEvent.layout.width)}>
      <View style={s.fitSizer} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <T v="priceXl" tabular numberOfLines={1} style={[textStyle, s.fitSizerText]} onLayout={(e) => setNatural(e.nativeEvent.layout.width)}>
          {text}
        </T>
      </View>
      {/* Hidden for the frame or two before it's measured, so an overlong figure never flashes unscaled. */}
      <Animated.View style={[measured ? { width: natural } : s.unmeasured, scaled]}>
        <RollingNumber v="priceXl" text={text} style={textStyle} />
      </Animated.View>
    </View>
  );
}

const useStyles = makeStyles(() => ({
  fitBox: { alignSelf: "stretch", alignItems: "center" },
  // Wide enough that the copy never wraps or shrinks: its width is the figure's own.
  fitSizer: { position: "absolute", top: 0, left: 0, width: 10000, opacity: 0, alignItems: "flex-start" },
  fitSizerText: { alignSelf: "flex-start" },
  unmeasured: { opacity: 0 },
  // The gap stands in for the spaces around the figure (iOS drops a Text's trailing space when it measures it).
  perPortion: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "flex-start", columnGap: 4, marginTop: 8 },
  freeFigure: { fontFamily: font.bold, fontSize: 48, lineHeight: 52, letterSpacing: -1.4 },
  slider: { marginTop: 20, height: 44, marginHorizontal: -4 },
  scaleEnds: { flexDirection: "row", justifyContent: "space-between" },
  alignItemsCenter: { alignItems: "center" },
  figureBox: { alignSelf: "stretch", minHeight: 72, justifyContent: "center" },
  marginTop8: { marginTop: 8 },
  minHeight20: { minHeight: 20 + 2 * 21.75 },
  marginTop20: { marginTop: 20 },
  minHeight12: { minHeight: 8 + 21.75 },
  capNote: { marginTop: 8 },
}));
