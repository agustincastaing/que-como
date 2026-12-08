// Haptic feedback. Never on web, and a failure is ignored: a missing buzz isn't worth a warning on every tap.
//
// The vocabulary, lightest to heaviest. Pick by what happened, not by how it should feel:
//   tapHaptic     a tap or a selection (chips, switches, tabs, steppers)
//   softHaptic    a detent: one notch of something continuous (the budget slider, a plate landing among many)
//   landHaptic    something set down for good (a swapped dish lands, the week is served)
//   notifyHaptic  the outcome of an action: done, done with problems, failed

import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

const ignore = () => {};

/** The light tick of a tap or a selection. */
export function tapHaptic() {
  if (Platform.OS !== "web") Haptics.selectionAsync().catch(ignore);
}

/** One notch of something continuous. Light enough to repeat many times a second. */
export function softHaptic() {
  if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(ignore);
}

/** A plate set on the table: one firm thud when something lands for good. */
export function landHaptic() {
  if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(ignore);
}

/** The outcome of an action: done, done with problems, or failed. */
export function notifyHaptic(kind: "success" | "warning" | "error") {
  if (Platform.OS === "web") return;
  const type = kind === "success" ? Haptics.NotificationFeedbackType.Success : kind === "warning" ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Error;
  Haptics.notificationAsync(type).catch(ignore);
}
