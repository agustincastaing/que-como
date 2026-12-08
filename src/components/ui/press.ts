// Press and selection feedback that runs on the UI thread. Pressable's own
// `pressed` style goes through a JS re-render per touch (and snaps); these
// drive shared values from onPressIn/onPressOut and ease them in 140 ms.

import { useEffect } from "react";
import { Pressable, type ViewStyle } from "react-native";
import Animated, { interpolateColor, ReduceMotion, type SharedValue, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { DUR, EASE_STANDARD } from "@/theme";

/** Pressable whose `style` may include animated styles. */
export const APressable = Animated.createAnimatedComponent(Pressable);

export interface PressOptions {
  /** Scale while pressed (1 = unchanged). */
  scale?: number;
  /** Opacity while pressed (1 = unchanged), relative to `restOpacity`. */
  opacity?: number;
  /** Opacity at rest (a dimmed, unusable option). The animated style owns opacity, so pass it here, not in `style`. */
  restOpacity?: number;
  /** [resting, pressed] background. Keep the pair stable per call site. */
  bg?: readonly [string, string];
  /** Snap back when the control becomes disabled mid-press. */
  disabled?: boolean;
}

/** Spread `handlers` on an APressable and add `style` to its style array. */
export function usePress({ scale = 1, opacity = 1, restOpacity = 1, bg, disabled }: PressOptions) {
  const p = useSharedValue(0);
  const style = useAnimatedStyle(() => {
    const t = p.get();
    const out: { -readonly [K in keyof ViewStyle]?: ViewStyle[K] } = {};
    if (scale !== 1) out.transform = [{ scale: 1 + (scale - 1) * t }];
    if (opacity !== 1 || restOpacity !== 1) out.opacity = restOpacity * (1 + (opacity - 1) * t);
    if (bg) out.backgroundColor = interpolateColor(t, [0, 1], [bg[0], bg[1]]);
    return out;
  });
  useEffect(() => {
    if (disabled) p.set(0);
  }, [disabled, p]);
  return {
    style,
    handlers: {
      onPressIn: () => p.set(withTiming(1, { duration: 90, easing: EASE_STANDARD, reduceMotion: ReduceMotion.System })),
      onPressOut: () => p.set(withTiming(0, { duration: DUR.press, easing: EASE_STANDARD, reduceMotion: ReduceMotion.System })),
    },
  };
}

/** 0 → 1 as `selected` turns on, eased. Starts at its current state (no animation on mount). */
export function useSelect(selected: boolean, easing = EASE_STANDARD): SharedValue<number> {
  const v = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    v.set(withTiming(selected ? 1 : 0, { duration: DUR.state, easing, reduceMotion: ReduceMotion.System }));
  }, [selected, easing, v]);
  return v;
}

/** `#rrggbb` fully transparent, so color fades don't pass through grey. */
export function clear(hex: string) {
  "worklet"; // called inside animated styles: a plain JS function there throws on the UI thread and kills the app
  return `${hex}00`;
}
