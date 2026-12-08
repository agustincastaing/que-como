// "Armando tu semana…": a calm screen that generates the plan and prefetches
// the prices before opening the week.

import { Redirect, router } from "expo-router";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { AccessibilityInfo, View } from "react-native";
import Animated, { cancelAnimation, FadeIn, ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, DishPhoto, notifyHaptic, softHaptic, T } from "@/components/ui";
import { hasHandedSeed, planFor, takeSeed, takeStart } from "@/features/onboarding/draft";
import { runSpan } from "@/features/onboarding/week";
import { todayIso } from "@/lib/calendar";
import { planBudget } from "@/lib/planner";
import { mealsPhrase } from "@/lib/derive";
import { formatArs } from "@/lib/format";
import { countWeekPlanned, track } from "@/lib/analytics";
import { planGeneratedProps } from "@/lib/analytics/props";
import { type AppState, getState, setState, useAppState } from "@/lib/app-state";
import { storeHealth } from "@/lib/cart";
import { answeredSince, buildRequest, type CartRequestBody, fetchCart } from "@/lib/cart-client";
import { recipesById } from "@/lib/catalog";
import { storeMeta } from "@/lib/store-meta";
import { serveWeek } from "@/lib/ui-store";
import type { Plan, Profile, Recipe } from "@/lib/types";
import { EASE_OUT_EXPO, makeStyles } from "@/theme";
import { CookingPot } from "./CookingPot";

const MIN_MS = 2500;
/** Longest wait for prices once the store is answering: then the plan opens with what has arrived, and the rest fills in on Semana and Compras. */
const PRICE_WAIT_MS = 3500;
/** A store that hasn't answered a single line by now gets the "está tardando" notice… */
const SLOW_MS = 12000;
/** …and by now the failure screen. */
const ERROR_MS = 25000;
const STAGE_MS = 650;
/**
 * Once the prices are in, the line fills to 100% and holds a beat before the week opens: the
 * finish is seen (and felt: the success haptic lands here), not cut off by the screen change.
 */
export const FINISH_HOLD_MS = 400;
/** A plate's set-down is 480 ms out-expo: by this point it has visibly landed. */
const LAND_MS = 120;
const TRACK_W = 176;

export function Generating() {
  const app = useAppState();
  // Only the onboarding hands a week over. A bare link (quecomo://armando) must not replace the week
  // already planned, with no way back: it opens that week instead. Decided once, on arrival.
  const [allowed] = useState(() => hasHandedSeed() || !getState().plan);
  if (!app) return <Frame>{null}</Frame>;
  if (!app.profile) return <Redirect href="/empezar" />;
  if (!allowed) return <Redirect href="/semana" />;
  return <GeneratingScreen app={app} profile={app.profile} />;
}

function GeneratingScreen({ app, profile }: { app: AppState; profile: Profile }) {
  const s = useStyles();
  const store = storeMeta(profile.store);
  // Generated once per visit, with the seed the onboarding previewed.
  const [plan] = useState<Plan>(() => planFor(profile, takeSeed(), { startDate: takeStart() }));
  const [stage, setStage] = useState(0);
  const [slow, setSlow] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The sequence runs once per attempt; later state updates (the plan being saved) must not cancel it.
  const appRef = useRef(app);
  // "Ver la semana sin precios" tapped twice, or the sequence racing it, must not push the plan twice.
  const leaving = useRef(false);
  const [startedAt] = useState(() => Date.now());

  /** The success haptic is the caller's: at 100% (the sequence) or on the tap ("Ver la semana sin precios"). */
  const goToPlan = (withPrices: boolean) => {
    if (leaving.current) return;
    leaving.current = true;
    track("Plan Generated", planGeneratedProps(plan, profile, withPrices, startedAt));
    countWeekPlanned();
    // Semana sets the days down as it opens, without a thud of its own: the success haptic just said it.
    serveWeek(plan.id, { quiet: true });
    setState({ plan });
    router.replace("/semana");
  };
  // The sequence below runs once per plan and attempt; leaving is not one of its dependencies.
  const leave = useEffectEvent(goToPlan);

  useEffect(() => {
    const current = appRef.current;
    let cancelled = false;
    const t0 = Date.now();
    // Every timer is tracked so unmounting (or retrying) leaves nothing running.
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          timers.delete(t);
          resolve();
        }, ms);
        timers.add(t);
      });
    const req = buildRequest({ ...current, plan });

    const slowTimer = setTimeout(() => {
      setSlow(true);
      track("Plan Generation Failed", { reason: "slow" });
    }, SLOW_MS);
    timers.add(slowTimer);
    // After PRICE_WAIT_MS the plan opens with the lines in so far, if the store is answering (the rest
    // keeps filling in on the week and the list). One that hasn't answered a single line yet gets
    // until ERROR_MS for a first one; then it's the failure screen.
    const answering = async (r: CartRequestBody) => {
      await sleep(PRICE_WAIT_MS);
      while (!cancelled && Date.now() - t0 < ERROR_MS) {
        if (answeredSince(r, t0) > 0) return true;
        await sleep(250);
      }
      return false;
    };
    // Prices load while the steps play. The plan opens once they're in, or at the cap above (never
    // before MIN_MS). A fetch that fails outright, or a store that is down, stops here.
    const priced: Promise<boolean> =
      req && req.lines.length
        ? Promise.race([
            // Offline or the store down resolves too, with most lines failed: that is a failure, not prices.
            fetchCart(req, { force: attempt > 0 }).then((data) => !storeHealth(data.lines).down),
            answering(req),
          ]).catch(() => false)
        : Promise.resolve(true);

    (async () => {
      for (const next of [1, 2, 3]) {
        await sleep(STAGE_MS);
        if (cancelled) return;
        setStage(next);
      }
    })();

    priced.then(async (ok) => {
      if (cancelled) return;
      clearTimeout(slowTimer);
      if (!ok) {
        setFailed(true);
        track("Plan Generation Failed", { reason: "failed" });
        notifyHaptic("error");
        return;
      }
      await sleep(Math.max(0, MIN_MS - (Date.now() - t0)));
      if (cancelled) return;
      setStage(4);
      notifyHaptic("success");
      await sleep(FINISH_HOLD_MS);
      if (cancelled) return;
      leave(true);
    });

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [plan, attempt]);

  const retry = () => {
    setFailed(false);
    setSlow(false);
    setStage(0);
    setAttempt((a) => a + 1);
  };

  const dishes: Recipe[] = [...new Set(plan.meals.filter((m) => !m.fromLeftovers).map((m) => m.recipeId))]
    .map((id) => recipesById.get(id))
    .filter((r): r is Recipe => !!r)
    .slice(0, 3);

  // What the person just told us comes back: their budget, their days.
  const span = runSpan({ start: plan.startDate, days: profile.days }, todayIso());
  const steps = [
    `Buscando precios en ${store.name}…`,
    profile.cheapest
      ? "Armando la semana más barata…"
      : profile.noCap
        ? "Eligiendo los platos, sin tope…"
        : planBudget(profile) < profile.budgetWeekly
        ? `Ajustando tus ${mealsPhrase(profile)} a ${formatArs(planBudget(profile))}…`
        : `Ajustando la semana a tus ${formatArs(profile.budgetWeekly)}…`,
    `Eligiendo ${mealsPhrase(profile)} ${span}…`,
    "Armando tu lista de compras…",
  ];
  const text = steps[Math.min(stage, 3)];
  // The last step can wait on the prices: it stops short of full until the plan opens.
  const pct = [10, 40, 70, 90, 100][stage];
  const slowText = `${store.name} está tardando más de lo normal. Seguimos intentando.`;

  // VoiceOver hears each step (a polite live region).
  useEffect(() => {
    if (!failed) AccessibilityInfo.announceForAccessibility(text);
  }, [text, failed]);
  useEffect(() => {
    if (slow && !failed) AccessibilityInfo.announceForAccessibility(slowText);
  }, [slow, failed, slowText]);

  if (failed) {
    return (
      <Frame>
        <T v="question" center accessibilityRole="header">
          No pudimos traer los precios
        </T>
        <T v="body" tone="muted" center style={s.status} accessibilityLiveRegion="polite">
          Tu semana ya está armada, pero no llegamos a {store.name}. Revisá tu conexión o probá de nuevo.
        </T>
        <View style={s.stageList}>
          <Button label="Probar de nuevo" onPress={retry} />
          <Button
            label="Ver la semana sin precios"
            variant="quiet"
            fullWidth
            onPress={() => {
              if (!leaving.current) {
                notifyHaptic("success");
                track("Plan Generation Failed", { reason: "no_prices" });
              }
              goToPlan(false);
            }}
          />
        </View>
      </Frame>
    );
  }

  return (
    <Frame>
      <CookingPot />
      {/* Two lines reserved: a step that wraps must not recentre the pot and the plates. */}
      <View style={s.actionSlot}>
        <Animated.View key={text} entering={FadeIn.duration(320).reduceMotion(ReduceMotion.System)}>
          <T v="titleLg" center accessibilityLiveRegion="polite" accessibilityLabel={`Armando tu semana. ${text}`}>
            {text}
          </T>
        </Animated.View>
      </View>
      <ProgressLine pct={pct} pulse={stage === 0 || stage === 3} />
      <View style={s.slowSlot} accessibilityElementsHidden={!slow}>
        {slow && (
          <Animated.View entering={FadeIn.duration(320).reduceMotion(ReduceMotion.System)}>
            <T v="body" tone="muted" center>
              {slowText}
            </T>
          </Animated.View>
        )}
      </View>
      <View style={s.thumbs} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {dishes.map((r, i) => (
          <DishDisc key={r.id} recipe={r} shown={stage > i} />
        ))}
      </View>
    </Frame>
  );
}

function ProgressLine({ pct, pulse }: { pct: number; pulse: boolean }) {
  const s = useStyles();
  const reduced = useReducedMotion();
  // 0..1, drawn as a slide of a full-width fill (no layout pass per frame).
  const width = useSharedValue(pct / 100);
  const opacity = useSharedValue(1);
  useEffect(() => {
    width.value = withTiming(pct / 100, { duration: 700, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System });
  }, [pct, width]);
  useEffect(() => {
    if (pulse && !reduced) opacity.value = withRepeat(withTiming(0.5, { duration: 1000, reduceMotion: ReduceMotion.System }), -1, true);
    else {
      cancelAnimation(opacity);
      opacity.value = withTiming(1, { duration: 200, reduceMotion: ReduceMotion.System });
    }
    return () => cancelAnimation(opacity);
  }, [pulse, reduced, opacity]);
  const fill = useAnimatedStyle(() => ({ transform: [{ translateX: (width.value - 1) * TRACK_W }], opacity: opacity.value }));
  return (
    <View
      style={s.track}
      accessibilityRole="progressbar"
      accessibilityLabel="Armando tu semana"
      accessibilityValue={{ min: 0, max: 100, now: pct }}
    >
      <Animated.View style={[s.fill, fill]} />
    </View>
  );
}

function DishDisc({ recipe, shown }: { recipe: Recipe; shown: boolean }) {
  const s = useStyles();
  const o = useSharedValue(shown ? 1 : 0);
  const was = useRef(shown);
  useEffect(() => {
    o.value = withTiming(shown ? 1 : 0, { duration: 480, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System });
    const landing = shown && !was.current;
    was.current = shown;
    if (!landing) return;
    // One light notch per plate as it lands (650 ms apart: never a burst).
    const t = setTimeout(softHaptic, LAND_MS);
    return () => clearTimeout(t);
  }, [shown, o]);
  // The set-down: the plate lands from 14px above.
  const a = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateY: (o.value - 1) * 14 }] }));
  return (
    <Animated.View style={[s.disc, a]}>
      <DishPhoto recipe={recipe} decorative thumb style={s.width72Height72} />
    </Animated.View>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.frame, { paddingTop: Math.max(insets.top, 20), paddingBottom: Math.max(insets.bottom, 20) }]}>
      <View style={s.inner}>{children}</View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  frame: { flex: 1, backgroundColor: c.enamel, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
  inner: { width: "100%", maxWidth: 480, alignItems: "center", marginTop: -64 },
  track: { marginTop: 20, height: 4, width: TRACK_W, borderRadius: 2, overflow: "hidden", backgroundColor: c.enamelSunken },
  fill: { height: "100%", width: TRACK_W, borderRadius: 2, backgroundColor: c.cobalt },
  disc: { width: 72, height: 72, borderRadius: 36, overflow: "hidden", backgroundColor: c.enamelSunken },
  width72Height72: { width: 72, height: 72 },
  status: { marginTop: 8 },
  stageList: { marginTop: 32, width: "100%", maxWidth: 320, gap: 4 },
  actionSlot: { height: 54, alignSelf: "stretch" },
  slowSlot: { marginTop: 16, height: 48, alignSelf: "stretch" },
  thumbs: { marginTop: 32, height: 72, flexDirection: "row", gap: 12 },
}));
