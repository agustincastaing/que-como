// The week's meals: the featured one (today's next meal) and the compact rows.

import { type Href, Link, router, useIsFocused } from "expo-router";
import { BookOpen, ChefHat, Clock, RefreshCw, Wallet } from "@/components/ui/icons";
import { createContext, useContext, useEffect, useRef } from "react";
import { Dimensions, type HostInstance, useWindowDimensions, View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, Keyframe, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { Button, DishPhoto, IconButton, T, Tag, Tappable } from "@/components/ui";
import { shareRecipe } from "@/features/recipe/share";
import { recipesById } from "@/lib/catalog";
import { costPerPortion, MEAL_LABEL, slotKey } from "@/lib/derive";
import { formatArs, formatMinutes } from "@/lib/format";
import type { PlannedMeal, Recipe } from "@/lib/types";
import { clearFresh, useFresh } from "@/lib/ui-store";
import { EASE_OUT_EXPO, HIT, makeStyles, radius, useColors } from "@/theme";
import { difficultyLabel, recipeHref } from "./actions";

/**
 * Bumped by the week's scroll view when scrolling settles; `paused` while a sheet
 * covers the list. Fresh rows use it to know when they've actually been seen.
 */
export const Viewport = createContext<{ tick: number; paused: boolean }>({ tick: 0, paused: false });

/** Per-portion cost at the store in use (Semana provides it from the cart); our estimate without one. */
export const PortionCost = createContext<(recipe: Recipe) => number>(costPerPortion);

/** At the largest text sizes a row stacks: the dish name gets the whole width and every line it needs. */
const BIG_TEXT = 1.5;

/** "Recién cambiada" stays until the row has been on screen for 2.5 s. */
function useClearWhenSeen(key: string, isFresh: boolean, ref: React.RefObject<HostInstance | null>) {
  const { tick, paused } = useContext(Viewport);
  const focused = useIsFocused();
  useEffect(() => {
    if (!isFresh || !focused || paused) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    ref.current?.measureInWindow((_x, y, _w, h) => {
      if (cancelled || !h) return;
      const winH = Dimensions.get("window").height;
      const visible = y + h * 0.4 >= 0 && y + h * 0.6 <= winH;
      if (visible) timer = setTimeout(() => clearFresh(key), 2500);
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [tick, paused, focused, isFresh, key, ref]);
}

/**
 * The set-down (DESIGN.md › Motion): a plate set on the table, `rise` px, 480 ms out-expo.
 * A new builder per call: `.delay()` on a shared one would change it everywhere.
 */
export function setDown(rise = 10, delay = 0) {
  return new Keyframe({
    0: { opacity: 0, transform: [{ translateY: rise }] },
    100: { opacity: 1, transform: [{ translateY: 0 }], easing: Easing.out(Easing.exp) },
  })
    .duration(480)
    .delay(delay)
    .reduceMotion(ReduceMotion.System);
}

// A swapped dish arrives like a plate set on the table.
const SET_DOWN = setDown();

// A dish that replaces another on a row that was already on screen (undo, rebuilt week).
const SWAPPED_IN = FadeIn.duration(180).reduceMotion(ReduceMotion.System);

/** The "just changed" rim: fades in and out over the photo, so the photo itself never resizes. */
function Rim({ on, radius: r }: { on: boolean; radius: number }) {
  const c = useColors();
  const o = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    o.set(withTiming(on ? 1 : 0, { duration: 220, reduceMotion: ReduceMotion.System }));
  }, [on, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.get() }));
  return <Animated.View pointerEvents="none" style={[{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderWidth: 2, borderColor: c.ink, borderRadius: r }, style]} />;
}

/** "Recién cambiada" on a compact row: its line opens and closes instead of popping the text around. */
function FreshTag({ show }: { show: boolean }) {
  const s = useStyles();
  const p = useSharedValue(show ? 1 : 0);
  useEffect(() => {
    p.set(withTiming(show ? 1 : 0, { duration: 200, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.System }));
  }, [show, p]);
  const style = useAnimatedStyle(() => ({ height: p.get() * TAG_LINE, opacity: p.get() }));
  return (
    <Animated.View style={[{ overflow: "hidden" }, style]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={s.paddingVertical2}>
        <Tag label="Recién cambiada" tone="new" />
      </View>
    </Animated.View>
  );
}
const TAG_LINE = 26;

/**
 * "Cambiar" answers the tap: its arrows take half a turn while the sheet comes up.
 * `spin` is called from the press; the style goes on the icon's wrapper.
 */
function useSpin() {
  const turns = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turns.get() * 180}deg` }] }));
  const spin = () => {
    // From wherever it is: a second tap mid-turn keeps going the same way instead of snapping back.
    turns.set(withTiming(Math.round(turns.get()) + 1, { duration: 360, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System }));
  };
  return { style, spin };
}

interface MealProps {
  meal: PlannedMeal;
  /** Show "Almuerzo"/"Cena" (households planning both). */
  showMeal: boolean;
  /** Day already gone: no swap, "ya pasó" (the day section fades it). */
  past?: boolean;
  isToday?: boolean;
  /** Opens the swap sheet: «menu» from the long-press menu, «row» (default) from the row's own button. */
  onSwap: (source?: "row" | "menu") => void;
}

interface RowProps extends Omit<MealProps, "onSwap"> {
  onSwap?: MealProps["onSwap"];
  /** A day of the previous week (planned ahead): opens the recipe, no swap, never "recién cambiada". */
  readOnly?: boolean;
}

/** `track` false for rows outside the plan: their slot keys belong to another week. */
function useMealBits(meal: PlannedMeal, track = true) {
  const fresh = useFresh();
  const key = slotKey(meal);
  const isFresh = track && fresh.includes(key);
  const ref = useRef<HostInstance>(null);
  useClearWhenSeen(key, isFresh, ref);
  return { key, isFresh, ref };
}

function open(recipe: Recipe, meal: PlannedMeal) {
  router.push(recipeHref(recipe.id, meal.day, meal.meal));
}

/** Context menu actions run while UIKit is still dismissing the menu: a sheet presented then gets dropped. */
const MENU_CLOSE_MS = 300;

/**
 * A dish that opens its recipe. On iOS 18+ the photo (`Link.AppleZoom` inside `children`) zooms into
 * the recipe's hero; a long press peeks at the recipe with a menu: Ver receta, Cambiar este plato
 * (`onSwap`, only where the row can swap), Compartir. Elsewhere (Android, older iOS) it is a plain
 * push and no menu. `children` is the single pressable: Link passes it onPress, so it must not
 * navigate on its own, and its `style` must be one object (Slot merges it; an array throws in dev).
 */
function DishLink({ href, recipe, portions, onSwap, children }: { href: Href; recipe: Recipe; portions: number; onSwap?: MealProps["onSwap"]; children: React.ReactElement }) {
  return (
    <Link href={href} asChild>
      <Link.Trigger>{children}</Link.Trigger>
      <Link.Preview />
      <Link.Menu>
        <Link.MenuAction icon="fork.knife" onPress={() => router.push(href)}>
          Ver receta
        </Link.MenuAction>
        {onSwap ? (
          <Link.MenuAction icon="arrow.triangle.2.circlepath" onPress={() => setTimeout(() => onSwap("menu"), MENU_CLOSE_MS)}>
            Cambiar este plato
          </Link.MenuAction>
        ) : null}
        <Link.MenuAction icon="square.and.arrow.up" onPress={() => setTimeout(() => shareRecipe(recipe, portions), MENU_CLOSE_MS)}>
          Compartir
        </Link.MenuAction>
      </Link.Menu>
    </Link>
  );
}

/** Today's next meal, big: 4:3 photo, name with "Cambiar", meta with "Ver receta". */
export function FeaturedMeal({ meal, showMeal, isToday, onSwap }: MealProps) {
  const s = useStyles();
  const c = useColors();
  const recipe = recipesById.get(meal.recipeId);
  const { isFresh, ref } = useMealBits(meal);
  const portionCost = useContext(PortionCost);
  const big = useWindowDimensions().fontScale >= BIG_TEXT;
  const swap = useSpin();
  if (!recipe) return null;
  const mealLabel = meal.fromLeftovers ? "Almuerzo" : MEAL_LABEL[meal.meal];
  const cost = formatArs(portionCost(recipe));

  return (
    <View ref={ref} style={s.featured}>
      <DishLink href={recipeHref(recipe.id, meal.day, meal.meal)} recipe={recipe} portions={meal.portions} onSwap={meal.fromLeftovers ? undefined : onSwap}>
        <Tappable
          // Link sets role "link" on its child: the row keeps reading as it always did.
          role="button"
          accessibilityRole="button"
          accessibilityLabel={`${isToday ? "Hoy" : "Próxima comida"}, ${mealLabel}: ${recipe.name}`}
          accessibilityHint="Abre la receta"
        >
          <Link.AppleZoom>
            <View>
              <Animated.View key={recipe.id} entering={isFresh ? SET_DOWN : SWAPPED_IN}>
                <DishPhoto recipe={recipe} decorative style={s.hero} transition={200} />
                <Rim on={isFresh} radius={radius.lg} />
                {isFresh && (
                  // Over the photo's corner so the card doesn't grow and shrink under the finger.
                  <Animated.View entering={FadeIn.duration(220).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(180).reduceMotion(ReduceMotion.System)} style={s.freshBadge}>
                    <Tag label="Recién cambiada" tone="new" />
                  </Animated.View>
                )}
              </Animated.View>
            </View>
          </Link.AppleZoom>
        </Tappable>
      </DishLink>
      <View style={s.tagsRow}>{showMeal && <T v="caps">{mealLabel}</T>}</View>
      <T v="titleLg" numberOfLines={big ? undefined : 3} style={s.marginTop8}>
        {recipe.name}
      </T>
      <View style={s.metaRow}>
        {meal.fromLeftovers ? (
          <T v="meta" tone="muted">
            Sobras de ayer
          </T>
        ) : (
          <>
            <Meta icon={<Clock size={15} color={c.inkMuted} />} text={formatMinutes(recipe.timeMinutes)} />
            <Meta icon={<ChefHat size={15} color={c.inkMuted} />} text={difficultyLabel(recipe)} />
            <Meta icon={<Wallet size={15} color={c.inkMuted} />} text={`${cost} por porción`} tabular />
          </>
        )}
      </View>
      {/* The day's two actions, side by side under the dish: nothing to hunt for. */}
      <View style={[s.actions, big && s.stacked]}>
        <Button
          label="Ver receta"
          variant="secondary"
          icon={<BookOpen size={16} color={c.ink} />}
          onPress={() => open(recipe, meal)}
          accessibilityLabel={`Ver la receta de ${recipe.name}`}
          style={s.action}
        />
        {!meal.fromLeftovers && (
          <Button
            label="Cambiar"
            variant="secondary"
            icon={
              <Animated.View style={swap.style}>
                <RefreshCw size={16} color={c.ink} />
              </Animated.View>
            }
            onPress={() => {
              swap.spin();
              onSwap();
            }}
            accessibilityLabel={`Cambiar ${recipe.name}`}
            style={s.action}
          />
        )}
      </View>
    </View>
  );
}

function Meta({ icon, text, tabular }: { icon: React.ReactNode; text: string; tabular?: boolean }) {
  const s = useStyles();
  return (
    <View style={s.meta}>
      {icon}
      <T v="meta" tone="muted" tabular={tabular}>
        {text}
      </T>
    </View>
  );
}

/** One compact row: photo, name, time · per-portion cost, and "Cambiar". The whole row opens the recipe. */
export function MealRow({ meal, showMeal, past, onSwap, readOnly }: RowProps) {
  const s = useStyles();
  const recipe = recipesById.get(meal.recipeId);
  const { isFresh, ref } = useMealBits(meal, !readOnly);
  const portionCost = useContext(PortionCost);
  const big = useWindowDimensions().fontScale >= BIG_TEXT;
  const swap = useSpin();
  const c = useColors();
  if (!recipe) return null;
  const mealLabel = meal.fromLeftovers ? "Almuerzo" : MEAL_LABEL[meal.meal];
  const cost = formatArs(portionCost(recipe));
  const meta = meal.fromLeftovers
    ? "Sobras de ayer"
    : `${formatMinutes(recipe.timeMinutes)} · ${cost} por porción`;
  const canSwap = !!onSwap && !readOnly && !meal.fromLeftovers && !past;

  return (
    <View ref={ref} style={[s.row, big && s.stacked]}>
      <DishLink href={readOnly ? `/receta/${recipe.id}` : recipeHref(recipe.id, meal.day, meal.meal)} recipe={recipe} portions={meal.portions} onSwap={canSwap ? onSwap : undefined}>
        <Tappable
          role="button"
          accessibilityRole="button"
          accessibilityLabel={[showMeal ? mealLabel : null, recipe.name, meta, past ? "ya pasó" : null, isFresh ? "recién cambiada" : null].filter(Boolean).join(", ")}
          accessibilityHint="Abre la receta"
          style={s.rowMain}
        >
          <Link.AppleZoom>
            <View>
              <Animated.View key={recipe.id} entering={isFresh ? SET_DOWN : SWAPPED_IN}>
                {/* A plain wrapper: the entering animation owns the outer view's opacity. */}
                <View style={past && s.pastPhoto}>
                  <DishPhoto recipe={recipe} decorative thumb style={s.thumb} />
                </View>
                <Rim on={isFresh} radius={radius.md} />
              </Animated.View>
            </View>
          </Link.AppleZoom>
          <View style={s.fillShrink}>
            {showMeal && <T v="caps">{mealLabel}</T>}
            <FreshTag show={isFresh} />
            <T v="title" tone={past ? "muted" : "ink"} numberOfLines={big ? undefined : 2} style={{ marginTop: showMeal ? 4 : 0 }}>
              {recipe.name}
            </T>
            <T v="meta" tone="muted" tabular style={s.marginTop4}>
              {meta}
            </T>
          </View>
        </Tappable>
      </DishLink>
      {canSwap && (
        <View style={[s.swapCol, big && s.swapColStacked]}>
          {/* The word lives on today's dish ("Cambiar", same arrows): here the arrows alone leave the name and price their line. */}
          <IconButton
            label={`Cambiar ${recipe.name}`}
            onPress={() => {
              swap.spin();
              onSwap?.();
            }}
          >
            <Animated.View style={swap.style}>
              <RefreshCw size={18} color={c.ink} />
            </Animated.View>
          </IconButton>
        </View>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  featured: { paddingTop: 4, paddingBottom: 16 },
  hero: { width: "100%", aspectRatio: 4 / 3, borderRadius: radius.lg },
  freshBadge: { position: "absolute", top: 10, left: 10 },
  tagsRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 4 },
  actions: { flexDirection: "row", gap: 8, marginTop: 14 },
  action: { flex: 1, alignSelf: "auto" },
  metaRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 14, rowGap: 4, marginTop: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.line },
  rowMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 14, minHeight: HIT },
  thumb: { width: 84, height: 84, borderRadius: radius.md },
  swapCol: { alignSelf: "center" },
  pastPhoto: { opacity: 0.6 },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  swapColStacked: { alignSelf: "flex-start", marginLeft: 98 },
  paddingVertical2: { paddingVertical: 2 },
  marginTop8: { marginTop: 8 },
  meta: { flexDirection: "row", alignItems: "center", gap: 5 },
  fillShrink: { flex: 1, minWidth: 0 },
  marginTop4: { marginTop: 4 },
}));
