// "No" without words: a control that can't go on shakes its head once.
// For a blocked "Seguir" and the like, together with notifyHaptic("warning").
// Reduce Motion: nothing moves (the haptic and the written reason still say it).

import { ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withTiming } from "react-native-reanimated";
import { EASE_STANDARD } from "@/theme";

const step = (to: number, duration: number) => withTiming(to, { duration, easing: EASE_STANDARD, reduceMotion: ReduceMotion.System });

/** Add `style` to an Animated.View and call `shake()` when the action is refused. */
export function useShake() {
  const x = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const shake = () => x.set(withSequence(step(-7, 50), step(6, 70), step(-4, 70), step(2, 60), step(0, 60)));
  return { style, shake };
}
