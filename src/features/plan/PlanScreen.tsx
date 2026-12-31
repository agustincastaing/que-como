// "Tu semana": the plan, by day, with today's next meal featured. In its last
// two days it offers planning the next week; once that one is planned ahead,
// the screen shows it, after what's left of the current one (weeks.ts).

import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { ChevronDown, Info, SlidersHorizontal } from "@/components/ui/icons";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import Animated, { FadeIn, ReduceMotion, useAnimatedStyle } from "react-native-reanimated";
import { Joined, JOIN_GAP, Button, DishPhoto, Doodle, IconButton, landHaptic, Screen, T, Tag, Tappable, tapHaptic, useSelect } from "@/components/ui";
import { recipesById } from "@/lib/catalog";
import { dayDate, isoDay } from "@/lib/calendar";
import { fullWeekDays, isEligible, planBudget } from "@/lib/planner";
import { type AppState, takeRefilledMeals, useAppState } from "@/lib/app-state";
import { useCart } from "@/lib/cart-client";
import { estimateFor, featuredMeal, mealsPhrase, planDate, planPhrase, plural, preferencePhrases, rangeLabel, restrictionPhrase, slotKey, startOfToday, storeCostPerPortion, todayIndex, unitPriceOf, weekdayName } from "@/lib/derive";
import { storeMeta } from "@/lib/store-meta";
import { useReviewAsk } from "@/lib/store-review";
import { useNow } from "@/lib/use-now";
import type { MealType, Plan, PlannedMeal, Profile, Recipe } from "@/lib/types";
import { servingFor, showToast, takeServing, useFresh, useServing } from "@/lib/ui-store";
import { canPlanNext, isUpcoming, lastDay, nextWeekStart, profileForWeek, smallPoolRepeats, tailOf } from "@/lib/weeks";
import { HIT, makeStyles, radius, softLayout, useColors } from "@/theme";
import { afterSheet, planNextWeek, repeatWeek, startsPhrase } from "./actions";
import { planFor } from "@/features/onboarding/draft";
import { AdjustSheet } from "./AdjustSheet";
import { endFlight, useFlight } from "@/features/table/flight";
import { FeaturedMeal, MealRow, PortionCost, setDown, Viewport } from "./meals";
import { EmptyPlan, NoRecipesPlan, PlanSkeleton } from "./states";
import { ShoppingDayHint } from "@/features/promos/ShoppingDayHint";
import { PmfCard } from "@/features/pmf/PmfCard";
import { useRemindersCard } from "@/features/reminders/RemindersOffer";
import { StartSheet } from "@/features/promos/StartSheet";
import { offerStart, type StartOffer } from "@/features/promos/start";
import { type Slot, SwapSheet } from "./SwapSheet";
import { offersBudgetFix } from "./money";
import { WeekTotal } from "./WeekTotal";

/** The recipe screen's pop takes ~350 ms on iOS. */
const POP_MS = 400;

/** A new week is served: its first days set down 60 ms apart (DESIGN.md › Motion); the rest are simply there. */
const SERVE_STAGGER_MS = 60;
const SERVE_MAX = 5;
/** Coming from the table each day's words appear as its plate lands: only a fade, so its photo is already where it will be. */
const FLIGHT_IN = Array.from({ length: SERVE_MAX }, (_, i) => FadeIn.delay(420 + i * 130).duration(300).reduceMotion(ReduceMotion.System));
const SERVE_IN = Array.from({ length: SERVE_MAX }, (_, i) => setDown(12, i * SERVE_STAGGER_MS));

/**
 * True on the renders of a plan that was just created (ui-store `serveWeek`), until it's been shown
 * once: then the mark is consumed, with one thud unless the creator already gave one. Launching
 * with a plan, coming back to the tab and a single swap (same plan id) never serve.
 */
export function useServedWeek(planId: string) {
  const serving = useServing()?.planId === planId;
  useEffect(() => {
    const s = takeServing(planId);
    if (s && !s.quiet) landHaptic();
  }, [planId]);
  return serving;
}

/** «Tu lista ya está» comes once the plates have landed. */
const LIST_TOAST_MS = 1900;

/**
 * The first time a week arrives from the generating screen: where most people stop is before opening the
 * list, so it says it's done, one tap away. Leaving the screen meanwhile cancels it, and the plates still
 * on their way.
 */
export function useArrival(plan: Plan, app: Pick<AppState, "tweaks">) {
  // Read before useServedWeek consumes it; only the generating screen serves quietly.
  const [arrived] = useState(() => servingFor(plan.id)?.quiet === true);
  const focused = useIsFocused();
  const here = useRef(false);
  const said = useRef(false);
  const n = estimateFor(plan, app.tweaks.pantry).length;
  useEffect(() => {
    if (here.current && !focused) endFlight();
    here.current = focused;
    if (!arrived || !focused || said.current || !n) return;
    const t = setTimeout(() => {
      said.current = true;
      showToast(`Tu lista ya está: ${plural(n, "producto", "productos")}.`, { label: "Ver la lista", onClick: () => router.navigate("/compras") });
    }, LIST_TOAST_MS);
    return () => {
      clearTimeout(t);
      said.current = true;
    };
  }, [arrived, focused, n]);
}

export function PlanScreen() {
  const app = useAppState();
  if (!app) return <PlanSkeleton />;
  if (!app.plan || !app.profile) return <EmptyPlan />;
  if (!app.plan.meals.length) return <NoRecipesPlan />;
  return <Week app={app} plan={app.plan} profile={app.profile} />;
}

function Week({ app, plan, profile }: { app: AppState; plan: Plan; profile: Profile }) {
  const s = useStyles();
  const c = useColors();
  const store = storeMeta(app.store);
  const cart = useCart(app);
  const [swapSlot, setSwapSlot] = useState<Slot | null>(null);
  const [swapOpen, setSwapOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const [startOffer, setStartOffer] = useState<StartOffer | null>(null);

  // Dishes that had to go at launch (gone from the catalog, or an allergen fixed in an update) were replaced: say so once.
  useEffect(() => {
    const n = takeRefilledMeals();
    if (n) showToast(n === 1 ? "Cambiamos una comida que ya no era para tu casa." : `Cambiamos ${n} comidas que ya no eran para tu casa.`);
  }, []);

  /**
   * The week ended, so the next one starts from nothing: like the first one, it may start the day
   * after the best shopping day ("¿Cuándo arrancamos?"). Last week's list stands in for the cart.
   * A week still running keeps its start (planNextWeek): no day is left without a plan.
   */
  const planAfterFinished = (st: AppState, p: Profile, finishedPlan: Plan) => {
    // The next one already has a later start (the Monday after a Monday-to-Friday week): nothing to offer.
    if (nextWeekStart(finishedPlan).getTime() > startOfToday().getTime()) return planNextWeek(p);
    const offer = offerStart("semana", () => ({ wallet: st.wallet, store: st.store, estimate: estimateFor(finishedPlan) }));
    // A later start is cut at its Sunday: the promo's saving is worked out on that shorter week (and must still
    // hold), and it's never a week cut to almost nothing.
    const later = offer?.suggestion.start;
    const week = later ? profileForWeek(p, later) : null;
    const full = fullWeekDays(p);
    if (offer && later && week && week.days >= Math.max(Math.ceil(full / 2), Math.min(3, full))) {
      const shorter = offerStart("semana", () => ({ wallet: st.wallet, store: st.store, estimate: estimateFor(planFor(week, finishedPlan.seed, { startDate: later })) }));
      if (shorter && isoDay(shorter.suggestion.start) === isoDay(later)) {
        setStartOffer({ ...offer, suggestion: { ...offer.suggestion, best: shorter.suggestion.best } });
        return;
      }
    }
    planNextWeek(p);
  };

  const openSwap = (slot: Slot) => {
    setSwapSlot(slot);
    setSwapOpen(true);
  };

  // /semana?cambiar=2-cena opens the swap sheet (from the recipe screen).
  // The recipe is still sliding away when the param lands: presenting a modal mid-transition
  // gets dropped or stutters on iOS, so the sheet waits for the pop to finish.
  const { cambiar } = useLocalSearchParams<{ cambiar?: string }>();
  const swapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!cambiar) return;
    const [d, m] = cambiar.split("-");
    const day = Number(d);
    // Only for a slot the week really has: a link can name any day (quecomo://semana?cambiar=99-cena).
    if (plan.meals.some((x) => x.day === day && x.meal === m)) {
      if (swapTimer.current) clearTimeout(swapTimer.current);
      swapTimer.current = setTimeout(() => openSwap({ day, meal: m as MealType, source: "recipe" }), POP_MS);
    }
    router.setParams({ cambiar: undefined });
    // openSwap only sets state. A plan change with no param pending does nothing.
  }, [cambiar, plan.meals]);
  useEffect(() => () => {
    if (swapTimer.current) clearTimeout(swapTimer.current);
  }, []);

  const days = lastDay(plan) + 1;
  const now = useNow();
  const tIdx = todayIndex(plan, now);
  // Planned ahead: nothing of it is "today's" yet, and the days left of the current week come first.
  const upcoming = isUpcoming(plan, now);
  const featured = upcoming ? undefined : featuredMeal(plan, now);
  const finished = !upcoming && !featured;
  const reminders = useRemindersCard(!finished);
  const tail = useMemo(() => tailOf(app.history, plan, profile, now), [app.history, plan, profile, now]);
  const sub = [rangeLabel(plan, days), planPhrase(profile), ...preferencePhrases(plan, profile), ...restrictionPhrase(profile)];
  const showMeal = profile.meals.length > 1;

  // A small pool (vegan + allergies) repeats dishes: say so instead of letting it look like a bug.
  const cooked = plan.meals.filter((m) => !m.fromLeftovers);
  const distinct = new Set(cooked.map((m) => m.recipeId)).size;
  const smallPool = useMemo(() => smallPoolRepeats(plan, app.history, profile), [plan, app.history, profile]);
  const repeats =
    distinct < cooked.length
      ? "Algunas recetas se repiten."
      : smallPool
        ? `${smallPool.quick ? "Con ese tiempo para cocinar tenemos" : "Tenemos"} ${plural(smallPool.recipes, "receta", "recetas")} para tu casa: algunas se repiten de una semana a la otra.`
        : null;
  const removedFit = profile.removedRecipes?.some((id) => {
    const r = recipesById.get(id);
    return !!r && isEligible(r, { ...profile, removedRecipes: undefined });
  });
  // The link opens the step that can actually widen the pool: an empty "no comen" list fixes nothing.
  const narrowedBy = smallPool?.quick
    ? { label: "Revisar el tiempo para cocinar", step: "tiempo" }
    : removedFit
      ? { label: "Revisar los platos que sacaste" }
      : profile.dislikedProteins.length || profile.dislikedIngredients.length
        ? { label: "Revisar lo que no comen", step: "no-comen" }
        : profile.avoidAllergens.length
          ? { label: "Revisar lo que no pueden comer", step: "alergias" }
          : { label: "Revisar cómo comen", step: "dieta" };

  const featuredKey = featured ? slotKey(featured) : null;
  // What's already been eaten folds into one line: opening the app at seven shows tonight's dish, not Monday's.
  const allDays = useMemo(() => byDay(plan.meals), [plan.meals]);
  const pastDays = allDays.filter((d) => d.day < tIdx);
  const liveDays = allDays.filter((d) => d.day >= tIdx);

  // Day sections are keyed by plan: a new week mounts fresh ones, so their set-down (an entering
  // animation, played once on mount) needs no pending state, and nothing replays on re-render.
  const served = useServedWeek(plan.id);
  const flying = !!useFlight();
  useArrival(plan, app);
  useReviewAsk(plan.id, useIsFocused());
  // The days already eaten (kept by a rebuilt week) don't arrive again.
  const servedDays = served ? [...new Set(plan.meals.map((m) => m.day))].filter((d) => d >= tIdx).slice(0, SERVE_MAX) : [];

  // Only "Recién cambiada" rows care where the list settled: otherwise scrolling re-renders nothing.
  const hasFresh = useFresh().length > 0;
  const bump = hasFresh ? () => setTick((t) => t + 1) : undefined;
  const paused = swapOpen || adjustOpen;
  const viewport = useMemo(() => ({ tick, paused }), [tick, paused]);
  // Per-portion prices at the store in use (its products, as Compras has them), not our estimate.
  const known = cart.known;
  const unitPrice = useCallback((id: string) => unitPriceOf(known(id)), [known]);
  // "Lo más barato posible" has no cap to be over or under.
  const budget = profile.cheapest || profile.noCap ? null : planBudget(profile);
  const portionCost = useCallback((r: Recipe) => storeCostPerPortion(r, unitPrice), [unitPrice]);

  return (
    <PortionCost.Provider value={portionCost}>
    <Viewport.Provider value={viewport}>
      <Screen scrollProps={{ onMomentumScrollEnd: bump, onScrollEndDrag: bump }}>
        <View style={s.header}>
          <View style={s.fillShrink}>
            <T v="headline" accessibilityRole="header">
              {finished ? "Semana terminada" : upcoming ? "La semana que viene" : "Tu semana"}
            </T>
            {/* Pieces, not one string: when the line wraps, no «·» is left at either end of a line. */}
            <View style={s.sub} accessible accessibilityLabel={sub.join(", ")}>
              {sub.map((piece, i) => {
                const text = (
                  <T key={piece} v="bodySm" tone="muted">
                    {piece}
                  </T>
                );
                return i === 0 ? text : <Joined key={piece}>{text}</Joined>;
              })}
            </View>
          </View>
          <IconButton label="Ajustar el plan" onPress={() => setAdjustOpen(true)} style={s.marginTopNeg2}>
            <SlidersHorizontal size={20} color={c.ink} />
          </IconButton>
        </View>

        <WeekTotal cart={cart} budget={budget} partial={planBudget(profile) < profile.budgetWeekly} storeName={store.name} />
        {!finished && <ShoppingDayHint app={app} cart={cart} />}

        {!finished && !cart.wait && offersBudgetFix(cart, budget) && (
          // The whole note is the link (44pt); the underlined words say where it goes.
          <Tappable accessibilityRole="link" accessibilityLabel="Cambiá un plato por uno más barato o subí el presupuesto" onPress={() => router.push("/empezar?paso=presupuesto&editar=1")} style={s.note}>
            <Info size={18} color={c.inkMuted} />
            <T v="bodySm" tone="muted" style={s.fill}>
              Cambiá un plato por uno más barato o{" "}
              <T v="bodySm" tone="accent" weight="semibold" style={s.underline}>
                subí el presupuesto
              </T>
              .
            </T>
          </Tappable>
        )}

        {!finished && repeats && (
          <Tappable accessibilityRole="link" accessibilityLabel={`${repeats} ${narrowedBy.label}`} onPress={() => (narrowedBy.step ? router.push(`/empezar?paso=${narrowedBy.step}&editar=1`) : router.navigate("/vos?sacados=1"))} style={s.note}>
            <Info size={18} color={c.inkMuted} />
            <T v="bodySm" tone="muted" style={s.fill}>
              {repeats}{" "}
              <T v="bodySm" tone="accent" weight="semibold" style={s.underline}>
                Revisar
              </T>
            </T>
          </Tappable>
        )}

        {!finished && canPlanNext(plan) && <NextWeek plan={plan} profile={profile} last={tIdx >= days - 1} />}

        {reminders.top && reminders.card}

        {finished ? (
          <View style={s.finished}>
            <Doodle name="olla" size={128} draw />
            <T v="bodyLg" tone="muted" center style={s.marginTop16MaxWidth320}>
              Ya cocinaste todo lo de esta semana. Armamos la que viene con lo mismo que nos contaste.
            </T>
            <Button label="Armar la semana que viene" onPress={() => planAfterFinished(app, profile, plan)} style={s.marginTop24} />
            <Button label="Repetir esta semana" variant="link" onPress={() => repeatWeek(profile, plan)} style={s.marginTop8} />
          </View>
        ) : (
          <View style={s.marginTop8}>
            {tail && (
              <View style={s.tail}>
                <T v="label" tone="muted" accessibilityRole="header">
                  Antes, lo que queda de esta semana
                </T>
                {byDay(tail.meals).map(({ day, meals }) => {
                  const date = planDate(tail, day);
                  return (
                    <Day key={day} date={date} isToday={day === todayIndex(tail, now)}>
                      {meals.map((m) => (
                        <MealRow key={slotKey(m)} meal={m} showMeal={showMeal} readOnly />
                      ))}
                    </Day>
                  );
                })}
                {!reminders.top && reminders.card}
              </View>
            )}
            {tail && (
              <T v="label" tone="muted" accessibilityRole="header" style={s.tailEnd}>
                Después, la nueva
              </T>
            )}
            {pastDays.length > 0 && (
              <PastDays plan={plan} days={pastDays}>
                {pastDays.map(({ day, meals }) => (
                  <Day key={`${plan.id}:${day}`} date={planDate(plan, day)} isToday={false} past>
                    {meals.map((m) => (
                      <MealRow key={slotKey(m)} meal={m} showMeal={showMeal} past />
                    ))}
                  </Day>
                ))}
              </PastDays>
            )}
            {liveDays.map(({ day, meals }, index) => {
              const date = planDate(plan, day);
              const isToday = day === tIdx;
              const order = servedDays.indexOf(day);
              const entering = order >= 0 ? (flying ? FLIGHT_IN : SERVE_IN)[order] : undefined;
              return (
                <Fragment key={`${plan.id}:${day}`}>
                  <Day date={date} isToday={isToday} entering={entering}>
                    {meals.map((m) => {
                      const key = slotKey(m);
                      const onSwap = (source: "row" | "menu" = "row") => openSwap({ day: m.day, meal: m.meal, source });
                      return key === featuredKey ? (
                        <FeaturedMeal key={key} meal={m} showMeal={showMeal} isToday={isToday} onSwap={onSwap} />
                      ) : (
                        <MealRow key={key} meal={m} showMeal={showMeal} onSwap={onSwap} />
                      );
                    })}
                  </Day>
                  {index === 0 && !tail && !reminders.top && reminders.card}
                </Fragment>
              );
            })}
            <View style={s.end} accessible accessibilityLabel="Eso es todo. Buen provecho.">
              <Doodle name="cuchara" size={64} />
              <T v="bodySm" tone="faint" center style={s.marginTop4}>
                Eso es todo. Buen provecho.
              </T>
            </View>
            <PmfCard />
          </View>
        )}
      </Screen>

      <SwapSheet plan={plan} profile={profile} open={swapOpen} slot={swapSlot} known={known} request={cart.request} pantry={app.tweaks.pantry} qtyOverride={app.tweaks.qtyOverride} productChoice={app.tweaks.productChoice} onClose={() => setSwapOpen(false)} />
      <StartSheet
        suggestion={startOffer?.suggestion ?? null}
        issuers={startOffer?.issuers ?? new Map()}
        action="Armar la semana"
        // A later start is cut at its Sunday (the week after starts on Monday): each option says how much it plans.
        mealsFrom={(from) => mealsPhrase(profileForWeek(profile, dayDate(from)))}
        onConfirm={(start) => {
          setStartOffer(null);
          afterSheet(() => planNextWeek(profile, start ?? undefined));
        }}
        onClose={() => setStartOffer(null)}
      />
      <AdjustSheet open={adjustOpen} onClose={() => setAdjustOpen(false)} profile={profile} plan={plan} storeName={store.name} />
    </Viewport.Provider>
    </PortionCost.Provider>
  );
}

/** Day sections, in plan order. */
function byDay(meals: PlannedMeal[]) {
  const out: { day: number; meals: PlannedMeal[] }[] = [];
  for (const m of meals) {
    const last = out[out.length - 1];
    if (last && last.day === m.day) last.meals.push(m);
    else out.push({ day: m.day, meals: [m] });
  }
  return out;
}

function Day({ date, isToday, past, entering, children }: { date: Date; isToday: boolean; past?: boolean; entering?: ReturnType<typeof setDown>; children: React.ReactNode }) {
  const s = useStyles();
  return (
    <Animated.View entering={entering} style={s.day}>
      <View style={s.dayHead} accessibilityRole="header" accessible accessibilityLabel={`${weekdayName(date)} ${date.getDate()}${isToday ? ", hoy" : ""}`}>
        {/* A day gone steps back in muted ink (still AA), not by fading the whole section. */}
        <T v="day" tone={past ? "muted" : "ink"}>
          {weekdayName(date)} {date.getDate()}
        </T>
        {isToday && <Tag label="Hoy" tone="now" />}
      </View>
      {children}
    </Animated.View>
  );
}

/** "Lunes", "Lunes y martes", "Lunes a miércoles". */
function daysPhrase(dates: Date[]) {
  const names = dates.map((d, i) => (i === 0 ? weekdayName(d) : weekdayName(d).toLowerCase()));
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} y ${names[1]}`;
  return `${names[0]} a ${names[names.length - 1]}`;
}

const PAST_THUMBS = 4;

/**
 * The days already gone, in one row: their dishes as small overlapping photos and "Lunes y martes ·
 * ya pasaron". Tapping it opens them in place (the chevron turns over); it starts closed every time.
 */
function PastDays({ plan, days, children }: { plan: Plan; days: { day: number; meals: PlannedMeal[] }[]; children: React.ReactNode }) {
  const s = useStyles();
  const c = useColors();
  const [open, setOpen] = useState(false);
  const turn = useSelect(open);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${180 * turn.get()}deg` }] }));
  const phrase = `${daysPhrase(days.map((d) => planDate(plan, d.day)))} · ${days.length === 1 ? "ya pasó" : "ya pasaron"}`;
  const dishes = days.flatMap((d) => d.meals).map((m) => recipesById.get(m.recipeId)).filter((r): r is Recipe => !!r).slice(0, PAST_THUMBS);
  return (
    <View style={s.past}>
      <Tappable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={phrase}
        accessibilityHint={open ? "Oculta los días que ya pasaron" : "Muestra los días que ya pasaron"}
        onPress={() => {
          tapHaptic();
          softLayout();
          setOpen((o) => !o);
        }}
        style={s.pastRow}
      >
        <View style={s.pastThumbs}>
          {dishes.map((r, i) => (
            <View key={`${r.id}:${i}`} style={[s.pastThumbRing, i > 0 && s.pastThumbOver]}>
              <DishPhoto recipe={r} decorative thumb style={s.pastThumb} />
            </View>
          ))}
        </View>
        <T v="bodySm" tone="muted" weight="medium" numberOfLines={1} style={s.fillShrink}>
          {phrase}
        </T>
        <Animated.View style={chevron}>
          <ChevronDown size={18} color={c.inkFaint} />
        </Animated.View>
      </Tappable>
      {open && children}
    </View>
  );
}

/** The week's last two days: plan the next one now (new dishes or the same again), so the shopping can be done ahead. */
function NextWeek({ plan, profile, last }: { plan: Plan; profile: Profile; last: boolean }) {
  const s = useStyles();
  const starts = startsPhrase(nextWeekStart(plan));
  return (
    <View style={s.next}>
      <T v="title" accessibilityRole="header">
        {last ? "Hoy termina tu semana" : "Mañana termina tu semana"}
      </T>
      <T v="bodySm" tone="muted" style={s.marginTop4}>
        Armá la que viene y hacé las compras con tiempo. La nueva {starts}.
      </T>
      <View style={s.nextActions}>
        <Button label="Planear la que viene" fullWidth={false} haptic={false} onPress={() => planNextWeek(profile)} />
        <Button label="Repetir esta" variant="secondary" onPress={() => repeatWeek(profile, plan)} accessibilityLabel="Repetir los platos de esta semana" />
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  header: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  note: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8, minHeight: HIT },
  sub: { flexDirection: "row", flexWrap: "wrap", columnGap: JOIN_GAP, marginTop: 6 },
  underline: { textDecorationLine: "underline" },
  finished: { marginTop: 40, alignItems: "center" },
  next: { marginTop: 16, padding: 16, borderRadius: radius.lg, backgroundColor: c.enamelSunken },
  nextActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  tail: { paddingBottom: 24, borderBottomWidth: 1, borderBottomColor: c.line },
  tailEnd: { marginTop: 24 },
  day: { marginTop: 22 },
  past: { marginTop: 8 },
  pastRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.line },
  pastThumbs: { flexDirection: "row", alignItems: "center", opacity: 0.75 },
  pastThumbRing: { borderRadius: radius.pill, borderWidth: 2, borderColor: c.enamel },
  pastThumbOver: { marginLeft: -10 },
  pastThumb: { width: 28, height: 28, borderRadius: radius.pill },
  dayHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 },
  end: { marginTop: 32, alignItems: "center", paddingTop: 20, borderTopWidth: 1, borderTopColor: c.line },
  fillShrink: { flex: 1, minWidth: 0 },
  marginTopNeg2: { marginTop: -2 },
  fill: { flex: 1 },
  marginTop16MaxWidth320: { marginTop: 16, maxWidth: 320 },
  marginTop24: { marginTop: 24 },
  marginTop8: { marginTop: 8 },
  marginTop4: { marginTop: 4 },
}));
