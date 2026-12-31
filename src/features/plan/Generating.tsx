// "Armando tu semana…": the week's table turns while the prices come in, the total adds up in the middle, and
// then every plate goes to its day in Semana (table/flight.ts).

import { Redirect, router } from "expo-router";
import { type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion, useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, notifyHaptic, T } from "@/components/ui";
import { hasHandedSeed, planFor, takePlan, takeSeed, takeStart } from "@/features/onboarding/draft";
import { runSpan } from "@/features/onboarding/week";
import { placedNow, takeTable, useCamera } from "@/features/table/camera";
import { startFlight } from "@/features/table/flight";
import { angleOf, dishesOf, ringFor } from "@/features/table/plates";
import { MiddleFigure, Table } from "@/features/table/Table";
import { fitsProfile } from "@/features/table/week-preview";
import { isoDay, todayIso } from "@/lib/calendar";
import { planBudget } from "@/lib/planner";
import { mealsPhrase, planDate, slotKey, weekdayShort } from "@/lib/derive";
import { formatArs } from "@/lib/format";
import { countWeekPlanned, track } from "@/lib/analytics";
import { planGeneratedProps } from "@/lib/analytics/props";
import { type AppState, getState, setState, useAppState } from "@/lib/app-state";
import { storeHealth } from "@/lib/cart";
import { answeredSince, buildRequest, type CartRequestBody, fetchCart, useCart } from "@/lib/cart-client";
import { storeMeta } from "@/lib/store-meta";
import { serveWeek } from "@/lib/ui-store";
import type { Plan, Profile } from "@/lib/types";
import { makeStyles } from "@/theme";

const MIN_MS = 2500;
/** Longest wait for prices once the store is answering: then the plan opens with what has arrived, and the rest fills in on Semana and Compras. */
const PRICE_WAIT_MS = 3500;
/** A store that hasn't answered a single line by now gets the "está tardando" notice… */
const SLOW_MS = 12000;
/** …and by now the failure screen. */
const ERROR_MS = 25000;
const STAGE_MS = 800;
/**
 * Once the prices are in, the line fills to 100% and holds a beat before the week opens: the
 * finish is seen (and felt: the success haptic lands here), not cut off by the screen change.
 */
export const FINISH_HOLD_MS = 300;
/** From the plates leaving the table to Semana. */
export const LIFT_MS = 200;
/** The table's speed while the prices come in (radians per second). */
const SPIN = 1.4;
/** The total takes this long to add up, whatever the store takes. */
const COUNT_MS = 2300;

/** The week from the onboarding's table when it's this profile's; planned here otherwise (a start moved later, the app reopened). */
function firstPlan(profile: Profile): Plan {
  const seed = takeSeed();
  const startDate = takeStart();
  const table = takePlan();
  return table && fitsProfile(table, profile, isoDay(startDate)) ? table : planFor(profile, seed, { startDate });
}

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
  // Decided once per visit.
  const [plan] = useState<Plan>(() => firstPlan(profile));
  const [stage, setStage] = useState(0);
  const [slow, setSlow] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The sequence runs once per attempt; later state updates (the plan being saved) must not cancel it.
  const appRef = useRef(app);
  // "Ver la semana sin precios" tapped twice, or the sequence racing it, must not push the plan twice.
  const leaving = useRef(false);
  const [startedAt] = useState(() => Date.now());

  // --- The table
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [placed] = useState(takeTable);
  const r = Math.min(width * 0.44, height * 0.22, 190);
  const y = insets.top + (height - insets.top - insets.bottom) * 0.38;
  /** The plates are off to Semana: the table goes down without them. */
  const [served, setServed] = useState(false);
  const camera = useCamera({ x: width / 2, y: served ? height + r : y, r, hub: 0.41, spin: stage < 4 ? SPIN : 0 }, placed, !failed);
  const dishes = useMemo(() => dishesOf(plan.meals, (day) => cap(weekdayShort(planDate(plan, day)))), [plan]);
  // The figure Semana opens with: our estimate at first, the store's prices as they come in. The fetch is the sequence's, below.
  const cart = useCart(useMemo(() => ({ ...app, plan }), [app, plan]), undefined, { enabled: false });
  const total = useCountUp(cart.total, !reduced);

  /** Every plate leaves from where it is on the table right now. */
  const takeOff = () => {
    const at = placedNow(camera);
    const { ring, size } = ringFor(dishes.length, r);
    const cooked = plan.meals.filter((m) => !m.fromLeftovers);
    startFlight(
      cooked.map((m, i) => {
        const a = angleOf(i, cooked.length) + at.rot;
        return { slot: slotKey(m), recipeId: m.recipeId, x: at.x + Math.cos(a) * ring * at.r, y: at.y + Math.sin(a) * ring * at.r, size: size * at.r };
      }),
    );
  };

  /** The success haptic is the caller's: at 100% (the sequence) or on the tap ("Ver la semana sin precios"). */
  const goToPlan = (withPrices: boolean) => {
    if (leaving.current) return;
    leaving.current = true;
    track("Plan Generated", planGeneratedProps(plan, profile, withPrices, startedAt));
    countWeekPlanned();
    // Semana sets the days down as it opens, without a thud of its own: the success haptic just said it.
    serveWeek(plan.id, { quiet: true });
    setState({ plan });
    if (reduced || failed) return router.replace("/semana");
    // The plates stay up in the air while the table and its words go: Semana comes up under them.
    takeOff();
    setServed(true);
    setTimeout(() => router.replace("/semana"), LIFT_MS);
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
    let withPrices = true;
    const priced: Promise<boolean> =
      req && req.lines.length
        ? Promise.race([
            // Offline or the store down resolves too, with most lines failed: that is a failure, not prices.
            // Lines we are waiting to ask for aren't a failure either: the week opens, at our estimates if there is nothing else.
            fetchCart(req, { force: attempt > 0 }).then((data) => {
              withPrices = !data.lines.length || data.lines.some((l) => l.status !== "pending");
              return !storeHealth(data.lines).down;
            }),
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
      leave(withPrices);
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

  const figure = `$ ${total.toLocaleString("es-AR")}`;
  return (
    <View style={s.screen}>
      <Table camera={camera} r={r} left={placed ? { dishes, ring: ringFor(dishes.length, placed.r) } : null} dishes={served ? null : dishes} instant={served} middleKey="total" middle={served ? null : <MiddleFigure figure={figure} caption="aprox. la semana" />} />
      <View style={[s.words, { top: y + r + 36 }]} accessibilityRole="progressbar" accessibilityLabel="Armando tu semana" accessibilityValue={{ min: 0, max: 100, now: pct }}>
        <View style={s.actionSlot}>
          {/* The one that leaves is gone before the next one is up: two half-faded lines can't be read. */}
          {!served && (
            <Animated.View key={text} entering={FadeIn.delay(110).duration(180).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(110).reduceMotion(ReduceMotion.System)} style={s.action}>
              <T v="titleLg" center accessibilityLiveRegion="polite" accessibilityLabel={`Armando tu semana. ${text}`}>
                {text}
              </T>
            </Animated.View>
          )}
        </View>
        <View style={s.slowSlot} accessibilityElementsHidden={!slow}>
          {slow && !served && (
            <Animated.View entering={FadeIn.duration(320).reduceMotion(ReduceMotion.System)}>
              <T v="body" tone="muted" center>
                {slowText}
              </T>
            </Animated.View>
          )}
        </View>
      </View>
    </View>
  );
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * The total adding up, quick at first and slower as it gets there; whole at once with Reduce Motion. It follows
 * `to` when a price moves it, and ends rounded to the hundred.
 */
export function useCountUp(to: number, on: boolean) {
  const end = Math.round(to / 100) * 100;
  const [v, setV] = useState(0);
  const [startedAt] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => {
      const p = Math.min(1, (Date.now() - startedAt) / COUNT_MS);
      const goal = end * (1 - Math.pow(1 - p, 2.2));
      if (p === 1) clearInterval(id);
      setV(p === 1 ? end : Math.round(goal / 10) * 10);
    }, 80);
    return () => clearInterval(id);
  }, [end, on, startedAt]);
  return on ? v : end;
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
  screen: { flex: 1, backgroundColor: c.enamel },
  words: { position: "absolute", left: 24, right: 24 },
  status: { marginTop: 8 },
  stageList: { marginTop: 32, width: "100%", maxWidth: 320, gap: 4 },
  actionSlot: { height: 58, alignSelf: "stretch" },
  action: { position: "absolute", left: 0, right: 0 },
  slowSlot: { marginTop: 16, height: 48, alignSelf: "stretch" },
}));
