import { useEffect, useRef } from "react";
import { View } from "react-native";
import Animated, { FadeInDown, FadeOutDown, ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { dismissToast, useToasts } from "@/lib/ui-store";
import { EASE_OUT_EXPO, makeStyles, PRESS_OPACITY, useColors } from "@/theme";
import { Tappable } from "./Tappable";
import { T } from "./Text";

const enter = FadeInDown.duration(260).easing(EASE_OUT_EXPO).reduceMotion(ReduceMotion.System);
const leave = FadeOutDown.duration(160).reduceMotion(ReduceMotion.System);
/** "Deshacer" answers the finger like every other link: it dims and gives a little, on the UI thread. */
const ACTION_PRESS = { opacity: PRESS_OPACITY, scale: 0.96 };

/** A pill on one line; taller (large text), corners that stay clear of the words. */
const RADIUS = 28;

/**
 * One toast at a time, 5 s. Rendered once in the root layout (and inside open
 * sheets). `bottomOffset` lifts it above a screen's pinned action; on tab
 * screens the native tab bar is already below the safe area inset.
 *
 * A second toast arriving while one is up replaces it in place (same view, new
 * text, a small nudge) instead of running exit + enter on top of each other.
 */
export function Toaster({ bottomOffset = 16 }: { bottomOffset?: number }) {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const toast = useToasts()[0];

  // Nudge when the text is swapped under a visible toast.
  const nudge = useSharedValue(0);
  const lastId = useRef<number | null>(null);
  useEffect(() => {
    const prev = lastId.current;
    lastId.current = toast?.id ?? null;
    if (toast && prev != null) nudge.set(withSequence(withTiming(1, { duration: 70, reduceMotion: ReduceMotion.System }), withTiming(0, { duration: 180, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System })));
  }, [toast, nudge]);
  const nudgeStyle = useAnimatedStyle(() => ({ transform: [{ translateY: 4 * nudge.get() }, { scale: 1 - 0.015 * nudge.get() }] }));

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => dismissToast(toast.id), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <View pointerEvents="box-none" style={[s.wrap, { bottom: insets.bottom + bottomOffset }]}>
      {toast && (
        <Animated.View key="toast" entering={enter} exiting={leave} style={s.slot} accessibilityLiveRegion="polite" accessibilityRole="alert">
          <Animated.View style={[s.toast, nudgeStyle]}>
            <T v="bodySm" weight="medium" numberOfLines={3} style={{ flex: 1, color: c.onCobalt, paddingVertical: 6 }}>
              {toast.message}
            </T>
            {toast.action && (
              <Tappable
                accessibilityRole="button"
                hitSlop={8}
                feedback={ACTION_PRESS}
                style={s.action}
                onPress={() => {
                  toast.action?.onClick();
                  dismissToast(toast.id);
                }}
              >
                <T v="bodySm" weight="semibold" style={{ color: c.onCobalt, textDecorationLine: "underline" }}>
                  {toast.action.label}
                </T>
              </Tappable>
            )}
          </Animated.View>
        </Animated.View>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  wrap: { position: "absolute", left: 16, right: 16, alignItems: "center", zIndex: 50 },
  slot: { width: "100%", maxWidth: 440 },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    width: "100%",
    borderRadius: RADIUS,
    backgroundColor: c.cobalt,
    paddingVertical: 6,
    paddingLeft: 20,
    paddingRight: 8,
  },
  action: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12 },
}));
