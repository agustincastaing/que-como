// The table behind the first run's questions: the household sits down, the week gets served and every answer
// changes what's on it. How much room it takes is in tableRoom; what the middle says, in useMiddle.

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, View } from "react-native";
import Animated, { FadeIn, ReduceMotion, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { Image } from "expo-image";
import { Doodle, T } from "@/components/ui";
import { IssuerMark } from "@/features/promos/IssuerMark";
import { useIssuers } from "@/features/promos/WalletStep";
import type { Camera } from "@/features/table/camera";
import { type Dish, dishesOf, type Ring } from "@/features/table/plates";
import { MiddleFigure, Table } from "@/features/table/Table";
import { nextPreview, type WeekPreview, whyNot } from "@/features/table/week-preview";
import { getState } from "@/lib/app-state";
import { catalog, recipesById } from "@/lib/catalog";
import { estimateFor, mealsPhrase, planDate, plural, preferencePhrases, weekdayShort } from "@/lib/derive";
import { formatArs } from "@/lib/format";
import { cartTotal, eligibleRecipes } from "@/lib/planner";
import { PROMO_LOGOS } from "@/lib/promos/logos";
import type { WalletPicks } from "@/lib/promos/wallet";
import { shortStoreName, storeMeta } from "@/lib/store-meta";
import { makeStyles, radius } from "@/theme";
import { baseProfile, type Draft } from "./draft";
import type { StepId } from "./step-defs";

/** How much the table would like on a phone with room to spare, and what each question needs under it (at the default text size). */
const ROOM: Partial<Record<StepId, { table: number; question: number }>> = {
  hogar: { table: 312, question: 300 },
  dias: { table: 288, question: 352 },
  presupuesto: { table: 288, question: 372 },
  alergias: { table: 296, question: 290 },
  dieta: { table: 296, question: 370 },
  "no-comen": { table: 288, question: 350 },
  pago: { table: 200, question: 440 },
  super: { table: 200, question: 440 },
};
/** Under this a plate is a dot: better no table and more room for the question. */
const MIN_ROOM = 132;

/** Height given to the table over a question, 0 when there's no room for one. `available`: what's between the header and the button. */
export function tableRoom(step: StepId, available: number, fontScale = 1): number {
  const want = ROOM[step];
  if (!want) return 0;
  // Large text: the question comes first.
  if (fontScale > 1.45) return 0;
  const left = available - want.question * Math.max(1, fontScale);
  // A little short, the end of the question scrolls: the table is the answer to it.
  const room = Math.min(want.table, Math.max(left, Math.min(MIN_ROOM + 20, available * 0.34)));
  return room < MIN_ROOM ? 0 : Math.round(room);
}

/** Radius of the table in that room: with people around it, their chairs need some of it. */
export const tableRadius = (step: StepId, room: number) => Math.max(0, room / 2 - (step === "hogar" ? 34 : 12));

/** At most one new week per this many ms while an answer is being dragged (the planner takes a few on a phone). */
const PLAN_EVERY_MS = 140;

/**
 * The week for the answers so far. Planned after the answer has been drawn, and at a steady pace under a drag,
 * so the control under the finger never waits for it.
 */
export function useWeekPreview(draft: Draft, on: boolean): WeekPreview | null {
  const [preview, setPreview] = useState<WeekPreview | null>(null);
  const last = useRef(0);
  useEffect(() => {
    if (!on) return;
    const wait = Math.max(0, last.current + PLAN_EVERY_MS - Date.now());
    const t = setTimeout(() => {
      last.current = Date.now();
      setPreview((prev) => nextPreview(prev, draft));
    }, wait);
    return () => clearTimeout(t);
  }, [draft, on]);
  // The pace counts from when the week was ready: one that took long doesn't use up its own pause.
  useEffect(() => {
    last.current = Date.now();
  }, [preview]);
  return on ? preview : null;
}

interface Props {
  step: StepId;
  draft: Draft;
  preview: WeekPreview | null;
  camera: Camera;
  /** The radius the table is going to. */
  r: number;
  /** The welcome's plates, when it handed the table over. */
  left: { dishes: readonly Dish[]; ring: Ring } | null;
}

export function OnboardingTable({ step, draft, preview, camera, r, left }: Props) {
  const plan = step === "hogar" ? null : preview?.plan;
  const dishes = useMemo(() => (plan ? dishesOf(plan.meals, (day) => cap(weekdayShort(planDate(plan, day)))) : null), [plan]);
  const why = (id: string) => {
    const recipe = recipesById.get(id);
    return recipe ? whyNot(recipe, baseProfile(draft)) : null;
  };
  const middle = useMiddle(step, draft, preview, r);
  useSaySwaps(preview, draft);
  return (
    <Table
      camera={camera}
      r={r}
      left={left}
      dishes={dishes}
      why={why}
      people={step === "hogar" ? { adults: draft.adults, kids: draft.kids } : null}
      middle={middle?.node}
      middleKey={middle?.key}
      middleLabel={middle?.label}
    />
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the answers add up to, in the middle of the table. */
function useMiddle(step: StepId, draft: Draft, preview: WeekPreview | null, r: number): { key: string; node: ReactNode; label?: string } | null {
  const s = useStyles();
  const plan = preview?.plan;
  const total = useMemo(() => (plan ? Math.round(cartTotal(estimateFor(plan, getState().tweaks.pantry)) / 100) * 100 : 0), [plan]);
  switch (step) {
    case "hogar":
      return { key: "pot", node: <Doodle name="olla" size={Math.round(r * 0.66)} /> };
    case "dias": {
      const [n, ...what] = mealsPhrase(draft).split(" ");
      return { key: `${n} ${what}`, node: <MiddleFigure r={r} big figure={n} caption={what.join(" ")} />, label: mealsPhrase(draft) };
    }
    case "presupuesto":
      // Our estimate, and it says so: the store's own prices come with the list.
      return plan ? { key: "total", node: <MiddleFigure r={r} figure={formatArs(total)} caption="aprox. la semana" short="aprox." />, label: `La semana sale aproximadamente ${formatArs(total)}` } : null;
    case "alergias":
    case "dieta":
    case "no-comen": {
      const n = eligibleRecipes(baseProfile(draft), catalog).length;
      return { key: "left", node: <MiddleFigure r={r} big figure={String(n)} caption={n === 1 ? "receta posible" : "recetas posibles"} short={n === 1 ? "receta" : "recetas"} />, label: plural(n, "receta posible", "recetas posibles") };
    }
    case "pago":
      return { key: "cards", node: <Cards picks={draft.wallet} /> };
    case "super": {
      if (!draft.storeTouched) return { key: "trolley", node: <Doodle name="changuito" size={Math.round(r * 0.66)} /> };
      const store = storeMeta(draft.store);
      const logo = PROMO_LOGOS[store.id];
      return {
        key: store.id,
        node: logo ? (
          <Image source={logo} style={r < 80 ? s.logoSmall : s.logo} contentFit="contain" />
        ) : (
          <T weight="heavy" center maxFontSizeMultiplier={1.2} style={[s.storeName, r < 80 && s.storeNameSmall]}>
            {shortStoreName(store.name)}
          </T>
        ),
      };
    }
    default:
      return null;
  }
}

/** VoiceOver doesn't see the plates change: it hears how many dishes an answer took off the table, or moved with a preference. */
function useSaySwaps(preview: WeekPreview | null, draft: Draft) {
  const before = useRef(preview);
  useEffect(() => {
    const prev = before.current;
    before.current = preview;
    if (!prev || !preview || prev.plan === preview.plan) return;
    if (prev.profile.diet === preview.profile.diet && (!!prev.profile.moreVeg !== !!preview.profile.moreVeg || !!prev.profile.lessRedMeat !== !!preview.profile.lessRedMeat)) {
      const had = new Set(prev.plan.meals.map((m) => m.recipeId));
      const changed = new Set(preview.plan.meals.map((m) => m.recipeId).filter((id) => !had.has(id))).size;
      if (changed) AccessibilityInfo.announceForAccessibility([`Cambiamos ${plural(changed, "plato", "platos")} de la semana`, ...preferencePhrases(preview.plan, preview.profile)].join(". ") + ".");
      return;
    }
    const gone = prev.plan.meals.filter((m) => {
      const r = recipesById.get(m.recipeId);
      return !m.fromLeftovers && r && whyNot(r, preview.profile);
    }).length;
    if (gone) AccessibilityInfo.announceForAccessibility(`Cambiamos ${plural(gone, "plato", "platos")} de la semana. ${plural(eligibleRecipes(preview.profile, catalog).length, "receta posible", "recetas posibles")}.`);
  }, [preview, draft]);
}

/** The cards the person pays with, dropped on the table in a fan. */
function Cards({ picks }: { picks: WalletPicks }) {
  const s = useStyles();
  const { byId } = useIssuers();
  const ids = [...picks.banks.map((b) => b.issuer), ...picks.wallets, ...picks.storeCards];
  return (
    <View style={s.cards}>
      {ids.map((id, i) => {
        const issuer = byId.get(id);
        return issuer ? (
          <Card key={id} at={i - (ids.length - 1) / 2} count={ids.length}>
            <IssuerMark issuer={issuer} size={22} />
          </Card>
        ) : null;
      })}
    </View>
  );
}

const DROP = { mass: 1, stiffness: 190, damping: 17, reduceMotion: ReduceMotion.System } as const;

function Card({ at, count, children }: { at: number; count: number; children: ReactNode }) {
  const s = useStyles();
  const fall = useSharedValue(1);
  const place = useSharedValue(at);
  const gap = useSharedValue(Math.min(24, 74 / count));
  useEffect(() => {
    fall.set(withSpring(0, DROP));
  }, [fall]);
  useEffect(() => {
    place.set(withSpring(at, DROP));
    gap.set(withSpring(Math.min(24, 74 / count), DROP));
  }, [at, count, place, gap]);
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: place.get() * gap.get() },
      { translateY: Math.abs(place.get()) * 3 + 170 * fall.get() },
      { rotate: `${place.get() * (gap.get() / 2) + 24 * fall.get()}deg` },
      { scale: 1 + 0.25 * fall.get() },
    ],
  }));
  return (
    <Animated.View entering={FadeIn.duration(120).reduceMotion(ReduceMotion.System)} style={[s.card, style]}>
      {children}
    </Animated.View>
  );
}

const useStyles = makeStyles((c) => ({
  logo: { width: 46, height: 46, borderRadius: radius.sm },
  logoSmall: { width: 32, height: 32, borderRadius: radius.xs },
  storeNameSmall: { fontSize: 13, lineHeight: 15 },
  storeName: { fontSize: 19, lineHeight: 22, letterSpacing: -0.5 },
  cards: { width: 1, height: 1 },
  card: {
    position: "absolute",
    left: -26,
    top: -18,
    width: 52,
    height: 36,
    paddingLeft: 5,
    borderRadius: 8,
    backgroundColor: c.white,
    justifyContent: "center",
    shadowColor: c.shadow,
    shadowOpacity: 0.24,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
}));
