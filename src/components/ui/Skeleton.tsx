import { useEffect } from "react";
import { type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import Animated, { cancelAnimation, makeMutable, ReduceMotion, type SharedValue, useAnimatedStyle, useReducedMotion, withRepeat, withTiming } from "react-native-reanimated";
import { useColors } from "@/theme";

// One pulse for every skeleton on screen: a single UI-thread animation that all
// blocks read, so rows stay in phase (also when they mount at different times)
// and 20 rows cost the same as one. It starts with the first mounted block and
// stops with the last.
let clock: SharedValue<number> | null = null;
let mounted = 0;
const getClock = () => (clock ??= makeMutable(1));

function usePulse(): SharedValue<number> {
  const o = getClock();
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) return;
    if (mounted++ === 0) o.set(withRepeat(withTiming(0.55, { duration: 1200, reduceMotion: ReduceMotion.System }), -1, true, undefined, ReduceMotion.System));
    return () => {
      if (--mounted === 0) {
        cancelAnimation(o);
        o.set(1);
      }
    };
  }, [o, reduced]);
  return o;
}

/** Shimmering placeholder block. Static under Reduce Motion. */
export function Skeleton({ width, height = 14, radius = 6, style }: { width?: DimensionValue; height?: DimensionValue; radius?: number; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  const o = usePulse();
  const a = useAnimatedStyle(() => ({ opacity: o.get() }));
  return <Animated.View style={[{ width, height, borderRadius: radius, backgroundColor: c.enamelSunken }, a, style]} />;
}
