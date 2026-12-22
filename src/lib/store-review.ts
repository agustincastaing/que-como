// Asking for an App Store review. The system draws the question and decides whether it shows (three
// times a year at most, never on TestFlight); the app only picks the moment: another week just planned.
// Apple's rules: never as the answer to a tap that promises it, never only to the people who are happy,
// never in exchange for anything. For the ones who want to write one there's Vos › «Calificar Qué Como».

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as StoreReview from "expo-store-review";
import { AppState as RNAppState } from "react-native";
import { warnInDev } from "./log";
import { persist, STORAGE_KEYS } from "./storage";

export const REVIEW_URL = "https://apps.apple.com/app/id6828653552?action=write-review";

/** The new week settles and its toast is read before anything comes over it. */
export const REVIEW_DELAY_MS = 6_000;
/** Between one ask and the next: the system's three a year, spread out. */
export const REVIEW_EVERY_MS = 120 * 86_400_000;

/** Asks once the week is on screen, if `still` holds by then and it wasn't asked lately. Never throws. */
export function askForReview(still: () => boolean) {
  setTimeout(() => {
    ask(still).catch(warnInDev("no pudimos pedir la reseña"));
  }, REVIEW_DELAY_MS);
}

async function ask(still: () => boolean) {
  const last = Number(await AsyncStorage.getItem(STORAGE_KEYS.reviewAsked));
  if (last && Date.now() - last < REVIEW_EVERY_MS) return;
  if (!(await StoreReview.isAvailableAsync())) return;
  if (!still() || RNAppState.currentState !== "active") return;
  persist(STORAGE_KEYS.reviewAsked, String(Date.now()));
  await StoreReview.requestReview();
}
