// Motion tokens (DESIGN.md › Motion). Easing: out-expo for what arrives,
// standard for state changes. Reduce Motion: every animation passes
// ReduceMotion.System (Reanimated), loops also check useReducedMotion(), and
// RN LayoutAnimation (softLayout) checks the OS flag itself.

import { AccessibilityInfo, LayoutAnimation } from "react-native";
import { Easing } from "react-native-reanimated";

/** --ease-out-expo. */
export const EASE_OUT_EXPO = Easing.bezier(0.16, 1, 0.3, 1);
/** --ease-standard. */
export const EASE_STANDARD = Easing.bezier(0.2, 0, 0, 1);
/** Ease-in-out (the doodles' steam, per keyframe half). */
export const EASE_IN_OUT = Easing.bezier(0.42, 0, 0.58, 1);
/** A slow start that speeds up (the pot's lid lifting). */
export const EASE_IN = Easing.bezier(0.5, 0, 0.75, 0);

/** Opacity of a pressed row, link or card (usePress / Tappable). */
export const PRESS_OPACITY = 0.6;

/** ms. press 140, state 220, sheet/progress 360, set-down 480. */
export const DUR = { press: 140, state: 220, sheet: 360, setDown: 480 } as const;

let reduceMotion = false;
let watching = false;
function watchReduceMotion() {
  if (watching) return;
  watching = true;
  try {
    AccessibilityInfo.isReduceMotionEnabled?.().then((v) => (reduceMotion = v)).catch(() => {});
    AccessibilityInfo.addEventListener?.("reduceMotionChanged", (v) => (reduceMotion = v));
  } catch {}
}

/**
 * Call right before the setState that adds, removes or resizes rows: the
 * layout change that follows eases (native, off the JS thread) instead of
 * popping. No-op with Reduce Motion.
 */
export function softLayout() {
  watchReduceMotion();
  if (reduceMotion) return;
  LayoutAnimation.configureNext({
    duration: DUR.state,
    create: { type: "easeInEaseOut", property: "opacity" },
    update: { type: "easeInEaseOut" },
    delete: { type: "easeInEaseOut", property: "opacity" },
  });
}
