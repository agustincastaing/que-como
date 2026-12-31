// The table: a round checked cloth seen from above, with the household's places or the week's dishes on it,
// and what it adds up to in the middle. It fills its parent, takes no touches and is hidden from screen
// readers (the questions and the middle say the same in words). See DESIGN.md › The table.

import { type ReactNode, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming } from "react-native-reanimated";
import Svg, { Circle, ClipPath, Defs, G, Path, Rect } from "react-native-svg";
import { DishPhoto, softHaptic, T } from "@/components/ui";
import { recipesById } from "@/lib/catalog";
import { DUR, makeStyles, useColors } from "@/theme";
import type { Camera } from "./camera";
import { angleOf, type Dish, LEAVE_MS, nextPlates, type PlateItem, type Ring, ringFor, settledPlates, WELCOME_RING } from "./plates";

const SYSTEM = ReduceMotion.System;
const SET = { mass: 1, stiffness: 170, damping: 19, reduceMotion: SYSTEM } as const;

export interface TableProps {
  camera: Camera;
  /** Radius the camera is going to: plates and places are sized for it, not for every frame on the way. */
  r: number;
  /** The week's dishes; null for none. */
  dishes?: readonly Dish[] | null;
  /** Dishes the previous screen left on the table: they're there from the first frame. */
  left?: { dishes: readonly Dish[]; ring: Ring } | null;
  /** The plates go with no exit of their own: another layer already took them. */
  instant?: boolean;
  /** Why a dish that leaves can't stay ("Tiene TACC"). */
  why?: (recipeId: string) => string | null;
  /** The welcome's seven big plates, the nearest one bigger. */
  welcome?: boolean;
  /** Who eats: a chair and a place for each. */
  people?: { adults: number; kids: number } | null;
  /** What the middle says; `middleKey` crossfades it. */
  middle?: ReactNode;
  middleKey?: string;
  /** Read by VoiceOver for the middle. */
  middleLabel?: string;
}

export function Table({ camera, r, dishes = null, left = null, instant, why, welcome, people = null, middle, middleKey, middleLabel }: TableProps) {
  const s = useStyles();
  const { items, drop } = usePlates(dishes, left, why);
  const count = items.filter((p) => !p.out).length;
  const ring = welcome ? WELCOME_RING : ringFor(count, r);
  // Words on a plate keep their size when the table shrinks, until the plate is too small to carry them.
  const px = ring.size * r;
  const words = Math.min(1.6, Math.max(0.9, WORDS / px));
  return (
    <View pointerEvents="none" style={s.fill}>
      <View style={s.fill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Seats people={people} r={r} camera={camera} what="chair" />
        <Cloth camera={camera} />
        <Seats people={people} r={r} camera={camera} what="place" />
        {(instant ? [] : items).map((p) => (
          <Plate key={p.id} item={p} count={Math.max(count, 1)} ring={ring} camera={camera} welcome={!!welcome} words={words} tags={px >= 40} onGone={drop} />
        ))}
      </View>
      <Middle camera={camera} width={r * 0.78} label={middleLabel} contentKey={middleKey}>
        {middle}
      </Middle>
    </View>
  );
}

const NONE: readonly Dish[] = [];

/** The plates on the table, following `dishes`; the ones that leave stay until their exit has played. */
function usePlates(dishes: readonly Dish[] | null, left: TableProps["left"], why?: (recipeId: string) => string | null) {
  const wanted = dishes ?? NONE;
  const [state, setState] = useState(() => {
    const first = left ? settledPlates(left.dishes, left.ring) : [];
    return { wanted, items: nextPlates(first, wanted, why, first.length ? 260 : 120) };
  });
  // Set during render, so the swap is in the same frame as the answer that caused it.
  if (state.wanted !== wanted && !sameDishes(state.wanted, wanted)) setState({ wanted, items: nextPlates(state.items, wanted, why) });
  const [drop] = useState(() => (id: string) => setState((st) => ({ ...st, items: st.items.filter((p) => p.id !== id) })));
  return { items: state.items, drop };
}

const sameDishes = (a: readonly Dish[], b: readonly Dish[]) => a.length === b.length && a.every((d, i) => d.slot === b[i].slot && d.recipeId === b[i].recipeId && d.tag === b[i].tag);

// --- Cloth ----------------------------------------------------------------------

/** Drawn once at this size and only transformed after that. */
const CLOTH = 500;
const CHECK = 25;
const STRIPES = Array.from({ length: CLOTH / CHECK / 2 }, (_, i) => i * CHECK * 2);

function Cloth({ camera }: { camera: Camera }) {
  const s = useStyles();
  const c = useColors();
  const { x, y, r, hub, rot } = camera;
  const cloth = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() - CLOTH / 2 }, { translateY: y.get() - CLOTH / 2 }, { scale: Math.max(0.001, (2 * r.get()) / CLOTH) }, { rotate: `${rot.get()}rad` }],
  }));
  const middle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() - HUB / 2 }, { translateY: y.get() - HUB / 2 }, { scale: Math.max(0.001, (2 * r.get() * hub.get()) / HUB) }],
  }));
  return (
    <>
      <Animated.View style={[s.cloth, cloth]} shouldRasterizeIOS renderToHardwareTextureAndroid>
        <Svg width={CLOTH} height={CLOTH}>
          <Defs>
            <ClipPath id="cloth">
              <Circle cx={CLOTH / 2} cy={CLOTH / 2} r={CLOTH / 2} />
            </ClipPath>
          </Defs>
          <G clipPath="url(#cloth)">
            <Rect width={CLOTH} height={CLOTH} fill={c.cloth} />
            {STRIPES.map((at) => (
              <Rect key={`v${at}`} x={at} width={CHECK} height={CLOTH} fill={c.clothCheck} />
            ))}
            {STRIPES.map((at) => (
              <Rect key={`h${at}`} y={at} width={CLOTH} height={CHECK} fill={c.clothCheck} />
            ))}
          </G>
          <Circle cx={CLOTH / 2} cy={CLOTH / 2} r={CLOTH / 2 - 11} fill="none" stroke={c.clothStitch} strokeWidth={2} strokeDasharray={[7, 5]} />
        </Svg>
      </Animated.View>
      <Animated.View style={[s.hub, middle]} />
    </>
  );
}

const HUB = 200;

// --- Plates ---------------------------------------------------------------------

/** The size a plate is drawn at; it's scaled from here. */
const PLATE = 140;
const LAND_MS = 200;
/** The size, on screen, of the plate its words are drawn for. */
const WORDS = 70;

interface PlateProps {
  item: PlateItem;
  count: number;
  ring: Ring;
  camera: Camera;
  welcome: boolean;
  /** Scale of the words on it (they're drawn for a plate shown at half its size). */
  words: number;
  tags: boolean;
  onGone: (id: string) => void;
}

function Plate({ item, count, ring, camera, welcome, words, tags, onGone }: PlateProps) {
  const s = useStyles();
  const recipe = recipesById.get(item.recipeId);
  const born = item.from ?? { count, ring };
  const angle = useSharedValue(angleOf(item.index, born.count));
  const far = useSharedValue(born.ring.ring);
  const size = useSharedValue(born.ring.size);
  /** 1 up in the air, 0 on the table. */
  const air = useSharedValue(item.settled ? 0 : 1);
  /** 0 on the table, 1 gone. */
  const gone = useSharedValue(0);

  // A plate on its way out keeps the place it had.
  useEffect(() => {
    if (item.out) return;
    angle.set(withSpring(angleOf(item.index, count), SET));
    far.set(withSpring(ring.ring, SET));
    size.set(withSpring(ring.size, SET));
  }, [item.out, item.index, count, ring.ring, ring.size, angle, far, size]);

  const landing = useRef({ delay: item.delay, settled: !!item.settled, quiet: !!item.quiet });
  useEffect(() => {
    const { delay, settled, quiet } = landing.current;
    if (settled) return;
    air.set(withDelay(delay, withSpring(0, SET), SYSTEM));
    if (quiet) return;
    // One light notch as each plate lands.
    const t = setTimeout(softHaptic, delay + LAND_MS);
    return () => clearTimeout(t);
  }, [air]);

  const { id, out, delay } = item;
  useEffect(() => {
    if (!out) return;
    gone.set(withDelay(delay, withTiming(1, { duration: LEAVE_MS, easing: Easing.bezier(0.3, 0, 0.7, 0.6), reduceMotion: SYSTEM }), SYSTEM));
    const t = setTimeout(() => onGone(id), delay + LEAVE_MS + 40);
    return () => clearTimeout(t);
  }, [out, delay, id, gone, onGone]);

  const { x, y, r, rot } = camera;
  const style = useAnimatedStyle(() => {
    const a = angle.get() + rot.get();
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const R = r.get();
    const up = air.get();
    const off = gone.get();
    // The welcome's nearest plate (at the bottom) is the one the middle talks about.
    const near = welcome ? 1 + 0.23 * Math.max(0, Math.min(1, (sin - 0.88) / 0.1)) : 1;
    const scale = Math.max(0.001, ((size.get() * R * near) / PLATE) * (1 + 0.7 * up + 0.25 * off));
    return {
      opacity: Math.max(0, Math.min(1, (1 - up) * 1.7)) * (1 - off),
      transform: [
        { translateX: x.get() + cos * (far.get() * R + 300 * off) - PLATE / 2 },
        { translateY: y.get() + sin * (far.get() * R + 240 * off) - 60 * up - 90 * off - PLATE / 2 },
        { scale },
      ],
    };
  });
  if (!recipe) return null;
  return (
    <Animated.View style={[s.plate, item.out && s.over, style]}>
      <View style={s.rim}>
        <DishPhoto recipe={recipe} decorative thumb={!welcome} style={s.food} transition={0} />
        {item.flag ? <Animated.View entering={FadeIn.duration(160).reduceMotion(SYSTEM)} style={s.veil} /> : null}
      </View>
      {tags && item.tag && !item.flag ? (
        <View style={[s.tagRow, { transform: [{ scale: words }] }]}>
          <View style={s.tag}>
            <T weight="bold" maxFontSizeMultiplier={1} style={s.tagText}>
              {item.tag}
            </T>
          </View>
        </View>
      ) : null}
      {item.flag ? (
        <Animated.View entering={FadeIn.duration(160).reduceMotion(SYSTEM)} style={s.flagRow}>
          <View style={[s.flag, { transform: [{ scale: words }] }]}>
            <T weight="bold" maxFontSizeMultiplier={1} numberOfLines={1} style={s.flagText}>
              {item.flag}
            </T>
          </View>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

// --- People ---------------------------------------------------------------------

const PLACE = 110;
const CHAIR_W = 54;
const CHAIR_H = 30;

/** Everyone around the table, evenly, from the seat nearest to the person. */
function Seats({ people, r, camera, what }: { people: { adults: number; kids: number } | null; r: number; camera: Camera; what: "chair" | "place" }) {
  const n = people ? people.adults + people.kids : 0;
  // A seat that was used stays mounted, so it can be put away.
  const [used, setUsed] = useState(n);
  if (n > used) setUsed(n);
  // The size and angles of the last household shown: leaving the question, the places shrink where they are.
  const [last, setLast] = useState({ n, adults: people?.adults ?? 0 });
  if (people && (last.n !== n || last.adults !== people.adults)) setLast({ n, adults: people.adults });
  const size = Math.min(72, Math.max(30, ((2 * Math.PI * r * 0.66) / Math.max(last.n, 1)) * 0.98));
  return (
    <>
      {Array.from({ length: used }, (_, i) => (
        <Seat key={i} what={what} index={i} count={Math.max(last.n, 1)} kid={i >= last.adults} here={i < n} size={size} camera={camera} />
      ))}
    </>
  );
}

function Seat({ what, index, count, kid, here, size, camera }: { what: "chair" | "place"; index: number; count: number; kid: boolean; here: boolean; size: number; camera: Camera }) {
  const s = useStyles();
  const c = useColors();
  const turn = Math.PI / 2 + (Math.min(index, count - 1) / count) * 2 * Math.PI;
  const own = size * (kid ? 0.76 : 1);
  const target = what === "chair" ? Math.min(CHAIR_W, Math.max(26, own * 0.86)) / CHAIR_W : (own * 1.12) / PLACE;
  const a = useSharedValue(turn);
  const scale = useSharedValue(target);
  const at = useSharedValue(0);
  // The first ones sit down one after the other; someone added later comes straight away.
  const order = useRef(index);
  useEffect(() => {
    a.set(withSpring(turn, SET));
    scale.set(withSpring(target, SET));
  }, [turn, target, a, scale]);
  useEffect(() => {
    const wait = here ? (order.current < 2 ? 260 + order.current * 110 : 0) + (what === "chair" ? 0 : 80) : 0;
    order.current = 99;
    at.set(withDelay(wait, here ? withSpring(1, SET) : withTiming(0, { duration: DUR.state, reduceMotion: SYSTEM }), SYSTEM));
  }, [here, at, what]);
  const { x, y, r } = camera;
  const ring = what === "chair" ? 1.05 : 0.66;
  const w = what === "chair" ? CHAIR_W : PLACE;
  const h = what === "chair" ? CHAIR_H : PLACE;
  const style = useAnimatedStyle(() => {
    const p = at.get();
    const d = ring * r.get() + (1 - p) * 60;
    return {
      opacity: Math.max(0, Math.min(1, p * 1.4)),
      transform: [{ translateX: x.get() + Math.cos(a.get()) * d - w / 2 }, { translateY: y.get() + Math.sin(a.get()) * d - h / 2 }, { rotate: `${a.get() - Math.PI / 2}rad` }, { scale: Math.max(0.001, scale.get() * (0.4 + 0.6 * p)) }],
    };
  });
  if (what === "chair") return <Animated.View style={[s.chair, style]} />;
  return (
    <Animated.View style={[s.place, style]}>
      <Svg width={PLACE} height={PLACE} viewBox="0 0 120 120">
        <Circle cx={60} cy={60} r={32} fill={c.white} stroke={c.onWhite} strokeWidth={2.6} />
        <Path d="M60 41.5C72 41.5 81 50.5 80.5 62C80 73.5 71 80 59.5 80" fill="none" stroke={c.onWhite} strokeWidth={1.9} strokeLinecap="round" />
        <Path d="M13 34V47C13 53 21 53 21 47V34M17 34V47M17 53V92M103 92V34C111 40 111.5 57 103.5 62" fill="none" stroke={c.doodleInk} strokeWidth={2.6} strokeLinecap="round" />
      </Svg>
    </Animated.View>
  );
}

// --- Middle ---------------------------------------------------------------------

function Middle({ camera, width, label, contentKey, children }: { camera: Camera; width: number; label?: string; contentKey?: string; children?: ReactNode }) {
  const s = useStyles();
  const { x, y } = camera;
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() - BOX / 2 }, { translateY: y.get() - BOX / 2 }] }));
  return (
    <Animated.View style={[s.middle, style]} accessible={!!label} accessibilityRole={label ? "text" : undefined} accessibilityLabel={label} accessibilityElementsHidden={!label} importantForAccessibility={label ? "yes" : "no-hide-descendants"}>
      {children ? (
        <Animated.View key={contentKey} entering={FadeIn.duration(DUR.state).reduceMotion(SYSTEM)} exiting={FadeOut.duration(160).reduceMotion(SYSTEM)} style={[s.middleContent, { width }]}>
          {children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const BOX = 240;
/** From this radius on the middle has its full type size. */
const FULL = 112;
/** Under it not even a word fits. */
const SMALLEST = 56;

/** A figure and what it counts, for the middle of a table of radius `r`: on a small one the figure shrinks and says it in one word (`short`). */
export function MiddleFigure({ figure, caption, short, big, r = FULL }: { figure: string; caption?: string; short?: string; big?: boolean; r?: number }) {
  const s = useStyles();
  const k = Math.min(1, r / FULL);
  const [size, line, spacing] = big ? [30, 32, -1] : [22, 24, -0.6];
  return (
    <>
      <T weight="heavy" center tabular numberOfLines={3} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={[s.figure, { fontSize: size * k, lineHeight: line * k, letterSpacing: spacing * k }]}>
        {figure}
      </T>
      {caption && r >= SMALLEST ? (
        <T v="meta" center numberOfLines={r < 84 ? 1 : 2} adjustsFontSizeToFit={r < 84} maxFontSizeMultiplier={1.2} style={r < 84 ? s.captionSmall : s.caption}>
          {r < 84 ? (short ?? caption) : caption}
        </T>
      ) : null}
    </>
  );
}

const useStyles = makeStyles((c) => ({
  fill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  cloth: { position: "absolute", top: 0, left: 0, width: CLOTH, height: CLOTH },
  hub: { position: "absolute", top: 0, left: 0, width: HUB, height: HUB, borderRadius: HUB / 2, backgroundColor: c.enamel },
  plate: { position: "absolute", top: 0, left: 0, width: PLATE, height: PLATE },
  over: { zIndex: 2 },
  rim: {
    width: PLATE,
    height: PLATE,
    borderRadius: PLATE / 2,
    backgroundColor: c.white,
    padding: PLATE * 0.06,
    shadowColor: c.shadow,
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 9 },
    elevation: 6,
  },
  food: { flex: 1, borderRadius: PLATE / 2 },
  veil: { position: "absolute", top: PLATE * 0.06, left: PLATE * 0.06, right: PLATE * 0.06, bottom: PLATE * 0.06, borderRadius: PLATE / 2, backgroundColor: c.enamel, opacity: 0.62 },
  // Twice the size it's read at: a plate is drawn at 140 and shown at about half.
  tagRow: { position: "absolute", left: -40, right: -40, bottom: -14, alignItems: "center" },
  tag: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 99, backgroundColor: c.enamel, shadowColor: c.shadow, shadowOpacity: 0.16, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  tagText: { fontSize: 24, lineHeight: 28 },
  flagRow: { position: "absolute", left: -90, right: -90, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  flag: { paddingHorizontal: 20, paddingVertical: 13, borderRadius: 99, backgroundColor: c.tomateInk },
  flagText: { fontSize: 25, lineHeight: 29, color: c.enamel },
  chair: { position: "absolute", top: 0, left: 0, width: CHAIR_W, height: CHAIR_H, borderTopLeftRadius: 14, borderTopRightRadius: 14, borderBottomLeftRadius: 9, borderBottomRightRadius: 9, borderWidth: 2.4, borderColor: c.doodleInk, backgroundColor: c.enamelRaised },
  place: { position: "absolute", top: 0, left: 0, width: PLACE, height: PLACE },
  // iOS cuts what sticks out of the text's own box, and the tilde of «Ñoquis» does: room above, given back outside.
  figure: { paddingTop: 6, marginTop: -6 },
  middle: { position: "absolute", top: 0, left: 0, width: BOX, height: BOX, alignItems: "center", justifyContent: "center" },
  middleContent: { position: "absolute", alignItems: "center", justifyContent: "center" },
  caption: { marginTop: 2 },
  captionSmall: { fontSize: 12, lineHeight: 13 },
}));
