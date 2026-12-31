// The round mark of a row in the list to buy in person: filled with a check once it's in the trolley.

import { useEffect } from "react";
import Animated, { interpolateColor, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { Check } from "@/components/ui/icons";
import { EASE_OUT_EXPO, makeStyles, useColors } from "@/theme";

export function PickMark({ on }: { on: boolean }) {
  const s = useStyles();
  const c = useColors();
  const p = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    p.set(withTiming(on ? 1 : 0, { duration: 160, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System }));
  }, [on, p]);
  const [bg, off, full] = [c.enamel, c.lineStrong, c.cobalt];
  const disc = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(p.get(), [0, 1], [bg, full]), borderColor: interpolateColor(p.get(), [0, 1], [off, full]) }));
  const check = useAnimatedStyle(() => ({ opacity: p.get(), transform: [{ scale: 0.6 + 0.4 * p.get() }] }));
  return (
    <Animated.View style={[s.mark, disc]}>
      <Animated.View style={check}>
        <Check size={18} strokeWidth={3} color={c.onCobalt} />
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = makeStyles(() => ({
  mark: { width: 32, height: 32, borderRadius: 16, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
}));
