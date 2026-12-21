// The layer the plates cross from the table to Semana on (flight.ts), above every screen. Each one opens from a
// plate into its dish's photo on the way.

import { useEffect, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DishPhoto, landHaptic } from "@/components/ui";
import { recipesById } from "@/lib/catalog";
import { makeStyles } from "@/theme";
import { endFlight, type FlyingPlate, land, type Landing, useFlight } from "./flight";

const EACH_MS = 130;
/** After this many they go together: the rest of a full week is below the fold. */
const LAST = 6;
/** By now a plate is on its photo: the photo takes over. */
const LAND_MS = 620;
/** Wait for the first photo to say where it is; the rest of the visible ones come with it. */
const GATHER_MS = 60;
/** The native tab bar, floating over the end of the list. */
const TAB_BAR = 84;

export function FlightLayer() {
  const f = useFlight();
  const s = useStyles();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const known = f ? Object.keys(f.landings).length > 0 : false;
  const [go, setGo] = useState(false);
  if (!f && go) setGo(false);
  useEffect(() => {
    if (!known) return;
    const t = setTimeout(() => setGo(true), GATHER_MS);
    return () => clearTimeout(t);
  }, [known]);
  const all = !!f && f.landed.length >= f.plates.length;
  useEffect(() => {
    if (!all) return;
    // One more frame with both on screen, so the photo is painted before its plate goes.
    const t = setTimeout(endFlight, 60);
    return () => clearTimeout(t);
  }, [all]);
  if (!f) return null;
  const floor = height - insets.bottom - TAB_BAR;
  return (
    <View pointerEvents="none" style={s.fill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {f.plates.map((p, i) => {
        const to = f.landings[p.slot] ?? null;
        // A photo below the fold (or under the tab bar) isn't seen: its plate heads there and fades on the way.
        const unseen = !!to && to.y + to.height * 0.6 >= floor;
        return <Flying key={p.slot} plate={p} to={to} unseen={unseen} go={go} delay={Math.min(i, LAST) * EACH_MS} />;
      })}
    </View>
  );
}

function Flying({ plate, to, unseen, go, delay }: { plate: FlyingPlate; to: Landing | null; unseen: boolean; go: boolean; delay: number }) {
  const s = useStyles();
  const t = useSharedValue(0);
  const seen = useSharedValue(1);
  const recipe = recipesById.get(plate.recipeId);
  const { slot } = plate;
  // The landing it left for: a later measure doesn't bend its way.
  const [target, setTarget] = useState<Landing | null>(null);
  const [fades, setFades] = useState(false);
  const [left, setLeft] = useState(false);
  if (go && !left) {
    setLeft(true);
    setTarget(to);
    setFades(unseen);
  }
  useEffect(() => {
    if (!left) return;
    if (!target) {
      seen.set(withDelay(delay / 2, withTiming(0, { duration: 220, reduceMotion: ReduceMotion.System }), ReduceMotion.System));
      const h = setTimeout(() => land(slot), delay / 2 + 220);
      return () => clearTimeout(h);
    }
    t.set(withDelay(delay, withSpring(1, { mass: 1, stiffness: 105, damping: 17.5, reduceMotion: ReduceMotion.System }), ReduceMotion.System));
    const h = setTimeout(() => {
      land(slot);
      if (!fades) landHaptic();
    }, delay + LAND_MS);
    return () => clearTimeout(h);
  }, [left, target, fades, delay, slot, t, seen]);

  const box = useAnimatedStyle(() => {
    const p = t.get();
    const m = Math.max(0, Math.min(1, p));
    const w = target ? plate.size + (target.width - plate.size) * p : plate.size;
    const h = target ? plate.size + (target.height - plate.size) * p : plate.size;
    const x = target ? plate.x + (target.x + target.width / 2 - plate.x) * p : plate.x;
    const y = target ? plate.y + (target.y + target.height / 2 - plate.y) * p : plate.y;
    return {
      opacity: seen.get() * (fades ? Math.max(0, 1 - m * 1.8) : 1),
      width: w,
      height: h,
      borderRadius: target ? (Math.min(w, h) / 2) * (1 - m) + target.radius * m : plate.size / 2,
      padding: plate.size * 0.06 * (1 - m),
      shadowOpacity: 0.22 * (1 - m),
      transform: [{ translateX: x - w / 2 }, { translateY: y - h / 2 }],
    };
  });
  const photo = useAnimatedStyle(() => {
    const m = Math.max(0, Math.min(1, t.get()));
    return { borderRadius: target ? (plate.size / 2) * (1 - m) + target.radius * m : plate.size / 2 };
  });
  if (!recipe) return null;
  return (
    <Animated.View style={[s.plate, box]}>
      <Animated.View style={[s.photo, photo]}>
        <DishPhoto recipe={recipe} decorative style={s.photo} transition={0} thumb={!target || target.width < 150} />
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = makeStyles((c) => ({
  fill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 40 },
  plate: { position: "absolute", top: 0, left: 0, backgroundColor: c.white, shadowColor: c.shadow, shadowRadius: 7, shadowOffset: { width: 0, height: 5 } },
  photo: { flex: 1, overflow: "hidden" },
}));
