// The pot on the stove: ingredients drop in while the week gets built.
// Static under reduced motion.

import { type ReactNode, useEffect } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";
import { Doodle } from "@/components/ui";
import { EASE_IN, useColors } from "@/theme";

const SIZE = 160;
const DROP = 24;
const CYCLE = 2400;

/** Pot-sized doodle with three ingredients falling in, in turns. Decorative. */
export function CookingPot() {
  const c = useColors();
  const reduced = useReducedMotion();
  // Positions are % of the pot's box.
  const drops: { left: number; delay: number; shape: ReactNode }[] = [
    { left: 0.34, delay: 0, shape: <Circle cx="12" cy="12" r="8" fill={c.doodleAccent} stroke={c.doodleInk} strokeWidth="2" /> },
    {
      left: 0.56,
      delay: 800,
      shape: <Path d="M8 4L19 19C20 20.5 18.5 22 17 21L5 8C5 6 6 4.5 8 4Z" fill={c.doodleYolk} stroke={c.doodleInk} strokeWidth="2" strokeLinejoin="round" />,
    },
    {
      left: 0.44,
      delay: 1600,
      shape: <Path d="M4 20C4 10 11 4 20 4C20 13 14 20 4 20ZM4 20L13 11" fill="none" stroke={c.doodleHerb} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />,
    },
  ];
  return (
    <View style={{ width: SIZE, height: SIZE, marginBottom: 24 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Doodle name="olla" size={SIZE} draw />
      {!reduced && drops.map((d) => <Drop key={d.left} left={d.left * SIZE} delay={d.delay}>{d.shape}</Drop>)}
    </View>
  );
}

function Drop({ left, delay, children }: { left: number; delay: number; children: ReactNode }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(
      delay,
      withRepeat(withTiming(1, { duration: CYCLE, easing: EASE_IN, reduceMotion: ReduceMotion.System }), -1, false, undefined, ReduceMotion.System),
      ReduceMotion.System,
    );
    return () => cancelAnimation(t);
  }, [t, delay]);
  // qc-drop: 0% hidden above, 18% visible, 70% inside the pot, 82–100% gone.
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.18, 0.7, 0.82, 1], [0, 1, 1, 0, 0]),
    transform: [
      { translateY: interpolate(t.value, [0, 0.7, 0.82, 1], [-26, 30, 40, 40]) },
      { rotate: `${interpolate(t.value, [0, 0.7, 0.82, 1], [-14, 8, 10, 10])}deg` },
    ],
  }));
  return (
    <Animated.View style={[{ position: "absolute", top: 0, left, width: DROP, height: DROP, opacity: 0 }, style]}>
      <Svg width={DROP} height={DROP} viewBox="0 0 24 24">
        {children}
      </Svg>
    </Animated.View>
  );
}
