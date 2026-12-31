// The recipe, as a stack screen over the tabs: full-bleed photo, what it
// takes, checkable ingredients and steps, and a "modo cocina" that keeps the
// screen on while cooking. Reads ?dia=&comida= (also ?day=&meal=) to know which
// slot of the week it was opened from.

import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { Link, router, useIsFocused, useIsPreview, useLocalSearchParams, usePreventZoomTransitionDismissal } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Check, ChevronLeft, Info, Share as ShareGlyph } from "@/components/ui/icons";
import { useEffect, useRef, useState } from "react";
import { Platform, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, interpolate, interpolateColor, ReduceMotion, useAnimatedReaction, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { Button, clear, DishPhoto, Doodle, IconButton, notifyHaptic, Stepper, Switch, T, tapHaptic, Tappable } from "@/components/ui";
import { difficultyLabel } from "@/features/plan/actions";
import { setDown } from "@/features/plan/meals";
import { containsText } from "@/features/library/library";
import { OutNotice } from "@/features/library/OutNotice";
import { track } from "@/lib/analytics";
import { noteSeenWeek } from "@/lib/reminder-offer";
import { useAppState } from "@/lib/app-state";
import { useNow } from "@/lib/use-now";
import { recipesById } from "@/lib/catalog";
import { useCart } from "@/lib/cart-client";
import { ALLERGEN_CONTAINS, ALLERGEN_LABEL, MEAL_LABEL, planDate, plannedMealFor, storeCostPerPortion, todayIndex, unitPriceOf, vegToSay, weekdayName } from "@/lib/derive";
import { formatArs, formatMinutes } from "@/lib/format";
import { holdMidTask } from "@/lib/mid-task";
import { householdPortions } from "@/lib/planner";
import type { Recipe } from "@/lib/types";
import { EASE_OUT_EXPO, HIT, makeStyles, radius, useColors, useScheme } from "@/theme";
import { openInApp } from "@/lib/open-link";
import { warnInDev } from "@/lib/log";
import { RecipeNotFound } from "./RecipeNotFound";
import { ingredientLabel, qtyLabel, shareRecipe } from "./share";

const DIET_TAG: Record<string, string> = { vegetariano: "Apta vegetariana", vegano: "Apta vegana" };
const KEEP_AWAKE_TAG = "que-como:modo-cocina";

/** Ticks survive leaving and coming back during the session (not persisted). */
const ticks = new Map<string, { ingredients: string[]; steps: number[] }>();


const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Ticking step `i` is the one that completes the recipe (the last one still unticked). */
export function finishesSteps(done: readonly number[], i: number, total: number) {
  return !done.includes(i) && new Set([...done, i]).size === total;
}

/**
 * Where a zoom-opened recipe can start its swipe back: the left edge, like any pushed screen.
 * Anywhere else UIKit's zoom would take a pull-down as "dismiss", and the photo's stretch is that gesture.
 */
const ZOOM_DISMISS_EDGE = 40;

/** A changed amount crossfades in place (the old one fades out where it was: no layout shift). */
const QTY_IN = FadeIn.duration(140).reduceMotion(ReduceMotion.System);
/** The closing line, when the last step is ticked. */
const DONE_IN = setDown(12);

export function RecipeScreen() {
  const params = useLocalSearchParams<{ id: string; dia?: string; comida?: string; day?: string; meal?: string; desde?: string }>();
  const id = one(params.id) ?? "";
  const recipe = recipesById.get(id);
  if (!recipe) return <RecipeNotFound />;
  return <RecipeView key={recipe.id} recipe={recipe} day={one(params.dia) ?? one(params.day) ?? null} mealType={one(params.comida) ?? one(params.meal) ?? null} from={one(params.desde)} />;
}

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace("/semana");
}

/** The floating back/share row under the status bar (6 + 44 + 6). */
const TOP_BAR_H = 56;

/** `from`: the tab it was opened from when it isn't the week (analytics). */
function RecipeView({ recipe, day, mealType, from }: { recipe: Recipe; day: string | null; mealType: string | null; from?: string }) {
  const s = useStyles();
  const c = useColors();
  const scheme = useScheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const app = useAppState();
  const id = recipe.id;
  // Peeked at from the week (long press): a read-only glance, it must not take over the status bar.
  const preview = useIsPreview();
  // A peek prefetches this screen behind Semana: only the copy in front may set the status bar.
  const focused = useIsFocused();
  usePreventZoomTransitionDismissal({ unstable_dismissalBoundsRect: { maxX: ZOOM_DISMISS_EDGE } });

  const browsed = from === "library" || from === "search" ? from : null;
  const planned = plannedMealFor(app?.plan, id, day, mealType);

  // Once per opening, and not for a peek (long press) nor the copy prefetched behind Semana.
  const viewed = useRef(false);
  useEffect(() => {
    if (preview || !focused || viewed.current) return;
    viewed.current = true;
    track("Recipe Viewed", { recipe_id: id, from_plan: !!planned, ...(browsed ? { source: browsed } : {}) });
    // Looking around Recetas isn't having seen the week: the reminders offer waits for that.
    if (!browsed) noteSeenWeek();
  }, [preview, focused, id, planned, browsed]);

  const basePortions = (() => {
    if (planned) {
      const cooked = planned.fromLeftovers ? app?.plan?.meals.find((m) => m.day === planned.day - 1 && m.meal === "cena") : planned;
      if (cooked?.portions) return cooked.portions;
    }
    return app?.profile ? householdPortions(app.profile) : 2;
  })();
  // Per portion at the store in use, from the prices Compras already has (no fetch from here).
  const cart = useCart(app, undefined, { enabled: false });
  const portionCost = storeCostPerPortion(recipe, (iid) => unitPriceOf(cart.known(iid)));
  const [override, setOverride] = useState<number | null>(null);
  // The amounts only crossfade once the portions have been changed here: never on opening.
  const qtyIn = override === null ? undefined : QTY_IN;
  // No exit: holding the stepper would stack a fading copy per step under every amount.
  const qtyOut = undefined;
  const portions = override ?? Math.max(1, Math.round(basePortions * 2) / 2);

  const saved = ticks.get(id);
  const [gotIngredients, setGotIngredients] = useState<string[]>(saved?.ingredients ?? []);
  const [doneSteps, setDoneSteps] = useState<number[]>(saved?.steps ?? []);
  /** Bumped when a tap completes the steps: the closing line sets down (0 = it's just there, as opened). */
  const [finished, setFinished] = useState(0);
  useEffect(() => {
    ticks.set(id, { ingredients: gotIngredients, steps: doneSteps });
  }, [id, gotIngredients, doneSteps]);

  const [cooking, setCooking] = useState(false);
  useEffect(() => {
    if (!cooking || Platform.OS === "web") return;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(warnInDev("no pudimos mantener la pantalla prendida"));
    // No OTA reload while cooking (use-ota-updates.ts).
    const release = holdMidTask("modo-cocina");
    return () => {
      release();
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(warnInDev("no pudimos soltar la pantalla"));
    };
  }, [cooking]);

  // Status bar: light over the photo, back to the theme's once the photo scrolls away.
  const heroH = Math.round(width * 0.82);
  const [pastHero, setPastHero] = useState(false);
  // Scroll runs on the UI thread: the band under the status bar, the pull-down stretch of the
  // photo and the status bar flip never set state per frame.
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
  });
  const pastAt = heroH - insets.top - TOP_BAR_H;
  useAnimatedReaction(
    () => scrollY.get() > pastAt,
    (now, prev) => {
      if (now !== prev) scheduleOnRN(setPastHero, now);
    },
    [pastAt],
  );
  // Pulling past the top: the photo grows from its bottom edge instead of showing a gap.
  const heroStretch = useAnimatedStyle(() => {
    const pull = Math.max(0, -scrollY.get());
    return { transform: [{ scale: 1 + pull / heroH }] };
  });
  const scrimFollow = useAnimatedStyle(() => ({ transform: [{ translateY: Math.min(0, scrollY.get()) }] }));
  const band = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.get(), [pastAt - 24, pastAt], [0, 1], "clamp") }));
  // The dish's name comes up into the band as its title scrolls away: mid-recipe, flour on your hands, it still says what you're cooking.
  const bandTitle = useAnimatedStyle(() => {
    const t = interpolate(scrollY.get(), [pastAt + 30, pastAt + 62], [0, 1], "clamp");
    return { opacity: t, transform: [{ translateY: (1 - t) * 6 }] };
  });

  const now = useNow();
  const have = new Set(Object.keys(app?.tweaks.pantry ?? {}));
  const avoided = app?.profile?.avoidAllergens ?? [];
  const contains = recipe.allergens;
  const conflict = contains.filter((a) => avoided.includes(a));
  const dietTags = (["vegano", "vegetariano"] as const).filter((d) => recipe.diets.includes(d)).slice(0, 1);
  const okNotes = [...avoided.filter((a) => !contains.includes(a)).map((a) => ALLERGEN_LABEL[a]), ...dietTags.map((d) => DIET_TAG[d])];
  const containsNotes = contains.filter((a) => !avoided.includes(a)).map((a) => ALLERGEN_CONTAINS[a]);

  const plannedDate = planned && app?.plan ? planDate(app.plan, planned.day) : null;
  const plannedLabel =
    planned && plannedDate ? `${weekdayName(plannedDate)} ${plannedDate.getDate()} · ${MEAL_LABEL[planned.meal]}${planned.fromLeftovers ? " (sobras)" : ""}` : null;
  // A day already eaten isn't changed from here either (Semana doesn't offer it).
  // Leftovers change the dinner that made them, the day before.
  const swapDay = planned ? (planned.fromLeftovers ? planned.day - 1 : planned.day) : 0;
  const pastDay = !!planned && !!app?.plan && swapDay < todayIndex(app.plan, now);
  const swapSlot = planned && !pastDay ? (planned.fromLeftovers ? `${planned.day - 1}-cena` : `${planned.day}-${planned.meal}`) : null;
  const pantry = recipe.pantry.filter((p) => p !== "agua");

  const veg = vegToSay(recipe, app?.profile);

  const share = () => {
    tapHaptic();
    void shareRecipe(recipe, portions);
  };

  const toggle = <V,>(list: V[], v: V) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <View style={s.root}>
      {!preview && focused && <StatusBar style={pastHero ? (scheme === "dark" ? "light" : "dark") : "light"} animated />}
      <Animated.ScrollView
        contentInsetAdjustmentBehavior="never"
        scrollEventThrottle={16}
        onScroll={onScroll}
        contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
      >
        {/* The zoom from the week lands on this box, not on the stretching photo inside it. */}
        <Link.AppleZoomTarget>
          {/* Not collapsable: the zoom needs this box to exist natively, to land on it and to shrink back from it. */}
          <View collapsable={false} style={{ height: heroH }}>
            {/* The photo is bundled and already decoded by the week: a short fade only covers the first paint. */}
            <Animated.View style={[{ transformOrigin: "bottom" }, heroStretch]}>
              <DishPhoto recipe={recipe} style={{ width: "100%", height: heroH }} transition={120} />
            </Animated.View>
            <Animated.View pointerEvents="none" style={[{ position: "absolute", top: 0, left: 0, right: 0 }, scrimFollow]}>
              <Svg height={insets.top + 72} width="100%">
                <Defs>
                  <LinearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={c.shadow} stopOpacity={0.42} />
                    <Stop offset="1" stopColor={c.shadow} stopOpacity={0} />
                  </LinearGradient>
                </Defs>
                <Rect x="0" y="0" width="100%" height="100%" fill="url(#scrim)" />
              </Svg>
            </Animated.View>
          </View>
        </Link.AppleZoomTarget>

        <View style={s.body}>
          <View style={s.titleBlock}>
            {plannedLabel && <T v="caps">{plannedLabel}</T>}
            <T v="titleLg" accessibilityRole="header">
              {recipe.name}
            </T>
            <T v="bodySm" tone="muted">
              {formatMinutes(recipe.timeMinutes)} · {difficultyLabel(recipe)} ·{" "}
              <T v="bodySm" tone="muted" tabular>
                {formatArs(portionCost)}
              </T>{" "}
              por porción
            </T>
            {veg && (
              <T v="bodySm" tone="muted" accessibilityLabel={`Unos ${veg} gramos de verdura por porción`}>
                Unos {veg} g de verdura por porción
              </T>
            )}
          </View>
          <T tone="muted" style={s.description}>
            {recipe.description}
          </T>

          {(okNotes.length > 0 || containsNotes.length > 0) && (
            <View style={s.notes}>
              {okNotes.map((n) => (
                <View key={n} style={s.note}>
                  <Check size={16} strokeWidth={2.4} color={c.albahaca} />
                  <T v="bodySm" tone="muted">
                    {n}
                  </T>
                </View>
              ))}
              {containsNotes.map((n) => (
                <View key={n} style={s.note}>
                  <Info size={16} color={c.inkMuted} />
                  <T v="bodySm" tone="muted">
                    {n}
                  </T>
                </View>
              ))}
            </View>
          )}
          {avoided.length > 0 && conflict.length === 0 && (
            <T v="meta" tone="muted" style={s.labelNote}>
              En los envasados, revisá la etiqueta.
            </T>
          )}
          {conflict.length > 0 && (
            <View style={s.conflict} accessibilityRole="alert">
              <Info size={18} color={c.tomateInk} style={s.marginTop2} />
              <T v="bodySm" tone="tomate" weight="semibold" style={s.fill}>
                {containsText(conflict)}. No es apta para tu casa: no la sumamos a tu semana.
              </T>
            </View>
          )}
          {app?.profile && conflict.length === 0 && <OutNotice recipe={recipe} profile={app.profile} />}

          <View style={s.cookMode}>
            <Switch
              checked={cooking}
              onChange={(v) => {
                setCooking(v);
                if (v) track("Cooking Mode Started", { recipe_id: id });
              }}
              label="Modo cocina"
              description="La pantalla no se apaga."
            />
          </View>

          {/* Ingredients */}
          <View style={s.section}>
            <View style={s.sectionHead}>
              <View style={s.flexShrink1}>
                <T v="titleLg" accessibilityRole="header">
                  Ingredientes
                </T>
              </View>
              {/* The unit sits under its figure, not across the row from it. */}
              <View style={s.portions}>
                {/* A big household cooking for tomorrow's lunch too can start above 16: "+" must never lower it. */}
                <Stepper compact label="Porciones" value={portions} min={1} max={Math.max(16, Math.ceil(portions))} step={0.5} onChange={setOverride} />
                <T v="meta" tone="muted" importantForAccessibility="no" accessibilityElementsHidden>
                  {portions === 1 ? "porción" : "porciones"}
                </T>
              </View>
            </View>
            <View style={s.list}>
              {recipe.ingredients.map((ri, i) => {
                const atHome = have.has(ri.ingredientId);
                const got = gotIngredients.includes(ri.ingredientId);
                const name = ingredientLabel(ri);
                const qty = qtyLabel(ri, portions);
                return (
                  <Tappable
                    key={ri.ingredientId}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: got }}
                    accessibilityLabel={`${name}${ri.note ? `, ${ri.note}` : ""}, ${qty}${atHome ? ", ya tenés" : ""}`}
                    accessibilityHint={got ? "Destildar" : "Tildar cuando lo tengas listo"}
                    onPress={() => {
                      tapHaptic();
                      setGotIngredients((l) => toggle(l, ri.ingredientId));
                    }}
                    style={[s.row, i > 0 && s.rowLine]}
                  >
                    <Tick checked={got} />
                    <T style={[s.rowText, got && s.struck]} tone={atHome || got ? "faint" : "ink"}>
                      {name}
                      {ri.note ? <T tone="faint">, {ri.note}</T> : null}
                      {atHome ? <T v="meta" tone="faint"> · ya tenés</T> : null}
                    </T>
                    <Animated.View key={qty} entering={qtyIn} exiting={qtyOut} style={s.qty}>
                      <T tabular tone={got ? "faint" : "muted"} style={s.qtyText}>
                        {qty}
                      </T>
                    </Animated.View>
                  </Tappable>
                );
              })}
            </View>
            {pantry.length > 0 && (
              <T v="bodySm" tone="muted" style={s.marginTop12}>
                Tenés que tener: {pantry.join(", ")}.
              </T>
            )}
          </View>

          {/* Steps */}
          <View style={[s.section, { marginTop: 40 }]}>
            <T v="titleLg" accessibilityRole="header">
              Preparación
            </T>
            <View style={s.steps}>
              {recipe.steps.map((step, i) => {
                const done = doneSteps.includes(i);
                return (
                  <Tappable
                    key={i}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: done }}
                    accessibilityLabel={`Paso ${i + 1}: ${step}`}
                    accessibilityHint={done ? "Marcar como pendiente" : "Marcar como hecho"}
                    onPress={() => {
                      // The tap that finishes the recipe gets the success instead of the tick (one haptic per tap).
                      if (finishesSteps(doneSteps, i, recipe.steps.length)) {
                        notifyHaptic("success");
                        track("Recipe Cooked", { recipe_id: id, steps: recipe.steps.length });
                        setFinished((n) => n + 1);
                      } else tapHaptic();
                      setDoneSteps((l) => toggle(l, i));
                    }}
                    style={s.step}
                  >
                    <StepMark n={i + 1} done={done} />
                    <T v="bodyLg" tone={done ? "faint" : "ink"} style={s.stepText}>
                      {step}
                    </T>
                  </Tappable>
                );
              })}
            </View>
            <Animated.View key={finished} entering={finished ? DONE_IN : undefined} style={s.done}>
              <Doodle name="cuchara" size={64} />
              <T tone="muted" style={s.fill}>
                Listo. Buen provecho.
              </T>
            </Animated.View>
          </View>

          {swapSlot && (
            <Button
              variant="secondary"
              fullWidth
              label="Cambiar este plato"
              style={s.marginTop40}
              onPress={() => router.dismissTo(`/semana?cambiar=${swapSlot}`)}
            />
          )}

          {recipe.imageCredit && (
            <T v="meta" tone="faint" style={s.marginTop32}>
              Foto:{" "}
              <T
                v="meta"
                tone="faint"
                accessibilityRole="link"
                style={s.underline}
                onPress={() => openInApp(recipe.imageCredit!.sourceUrl)}
              >
                {recipe.imageCredit.author}
              </T>{" "}
              · {recipe.imageCredit.license}
            </T>
          )}
        </View>
      </Animated.ScrollView>

      {/* Solid bar under the status bar and the back/share buttons once the photo is gone (fades in over the last 24pt): the text never runs under them. */}
      <Animated.View pointerEvents="none" style={[s.topBand, { height: insets.top + TOP_BAR_H }, band]} />
      {!preview && (
        <View pointerEvents="box-none" style={[s.topBar, { top: insets.top + 6 }]}>
          <IconButton label="Volver" onPress={goBack} style={s.floatBtn}>
            <ChevronLeft size={24} color={c.ink} />
          </IconButton>
          <Animated.View pointerEvents="none" style={[s.bandTitle, bandTitle]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <T v="title" numberOfLines={1} center>
              {recipe.name}
            </T>
          </Animated.View>
          <IconButton label="Compartir receta" onPress={share} style={s.floatBtn}>
            <ShareGlyph size={20} color={c.ink} />
          </IconButton>
        </View>
      )}
    </View>
  );
}

/** A step's disc: its number gives way to a check (scale 0.6→1 and fade, 160 ms, like Tick) as the disc fills. */
function StepMark({ n, done }: { n: number; done: boolean }) {
  const s = useStyles();
  const c = useColors();
  const p = useSharedValue(done ? 1 : 0);
  useEffect(() => {
    p.set(withTiming(done ? 1 : 0, { duration: 160, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System }));
  }, [done, p]);
  const on = c.albahaca;
  const off = clear(c.albahaca);
  const disc = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(p.get(), [0, 1], [off, on]) }));
  const check = useAnimatedStyle(() => ({ opacity: p.get(), transform: [{ scale: 0.6 + 0.4 * p.get() }] }));
  const num = useAnimatedStyle(() => ({ opacity: 1 - p.get(), transform: [{ scale: 1 - 0.4 * p.get() }] }));
  return (
    <Animated.View style={[s.stepNum, disc]}>
      <Animated.View style={[s.stepLayer, num]}>
        <T v="figure" tone="accent" tabular>
          {n}
        </T>
      </Animated.View>
      <Animated.View style={[s.stepLayer, check]}>
        <Check size={16} strokeWidth={2.8} color={c.onCobalt} />
      </Animated.View>
    </Animated.View>
  );
}

/** Checkbox disc: fills and the check pops in, 160 ms (instant under Reduce Motion). */
function Tick({ checked }: { checked: boolean }) {
  const s = useStyles();
  const c = useColors();
  const p = useSharedValue(checked ? 1 : 0);
  useEffect(() => {
    p.set(withTiming(checked ? 1 : 0, { duration: 160, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System }));
  }, [checked, p]);
  const bg = c.enamel;
  const off = c.lineStrong;
  const on = c.cobalt;
  const disc = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(p.get(), [0, 1], [bg, on]), borderColor: interpolateColor(p.get(), [0, 1], [off, on]) }));
  const mark = useAnimatedStyle(() => ({ opacity: p.get(), transform: [{ scale: 0.6 + 0.4 * p.get() }] }));
  return (
    <Animated.View style={[s.tick, disc]}>
      <Animated.View style={mark}>
        <Check size={14} strokeWidth={3} color={c.onCobalt} />
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.enamel },
  body: { paddingHorizontal: 20, paddingTop: 20, width: "100%", maxWidth: 560, alignSelf: "center" },
  titleBlock: { gap: 6 },
  description: { marginTop: 12 },
  notes: { marginTop: 16, flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 4 },
  note: { flexDirection: "row", alignItems: "center", gap: 6 },
  labelNote: { marginTop: 8 },
  conflict: { marginTop: 12, flexDirection: "row", gap: 8, alignItems: "flex-start" },
  cookMode: { marginTop: 20, borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.line },
  section: { marginTop: 28 },
  // From the top: the title centres on the stepper's buttons, not on the stepper plus its unit line.
  sectionHead: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" },
  list: { marginTop: 12, borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.line },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingVertical: 12 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line },
  rowText: { flex: 1, minWidth: 0 },
  struck: { textDecorationLine: "line-through" },
  qty: { flexShrink: 0 },
  qtyText: { textAlign: "right" },
  tick: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  steps: { marginTop: 16, gap: 20 },
  step: { flexDirection: "row", gap: 14, alignItems: "flex-start", minHeight: HIT },
  stepNum: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", marginTop: 0 },
  stepLayer: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  stepText: { flex: 1, fontSize: 18, lineHeight: 28.8 },
  done: { marginTop: 40, flexDirection: "row", alignItems: "center", gap: 12 },
  topBand: { position: "absolute", top: 0, left: 0, right: 0, backgroundColor: c.enamel, borderBottomWidth: 1, borderBottomColor: c.line },
  topBar: { position: "absolute", left: 12, right: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  bandTitle: { flex: 1, minWidth: 0 },
  portions: { alignItems: "center", gap: 2 },
  floatBtn: { backgroundColor: c.enamelRaised, borderRadius: radius.pill, shadowColor: c.shadow, shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  marginTop2: { marginTop: 2 },
  fill: { flex: 1 },
  flexShrink1: { flexShrink: 1, minHeight: 40, justifyContent: "center" },
  marginTop12: { marginTop: 12 },
  marginTop40: { marginTop: 40 },
  marginTop32: { marginTop: 32 },
  underline: { textDecorationLine: "underline" },
}));
