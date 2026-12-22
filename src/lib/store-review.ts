// Asking for an App Store review. The system draws the question and decides whether it shows (three
// times a year at most, never on TestFlight); the app only picks the moment: someone who already had a
// week planned another one, and is looking at it. Doing anything else first drops it until the next week.
// Apple's rules: never only to the people who are happy, never in exchange for anything. For the ones
// who want to write one there's Vos › «Calificar Qué Como».

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as StoreReview from "expo-store-review";
import { useEffect, useRef } from "react";
import { AppState as RNAppState } from "react-native";
import { warnInDev } from "./log";
import { persist, STORAGE_KEYS } from "./storage";
import { createStore, useStore } from "./store";

export const REVIEW_URL = "https://apps.apple.com/app/id6828653552?action=write-review";

/** The new week settles and its toast is read before anything comes over it. */
export const REVIEW_DELAY_MS = 6_000;
/** Between one ask and the next: the system's three a year, spread out. */
export const REVIEW_EVERY_MS = 120 * 86_400_000;

/** The week whose arrival is worth asking after. */
const wanted = createStore<string | null>(null);

/** Another week was planned after one that was lived: Semana asks once it's been on screen for a moment. */
export function wantReview(planId: string) {
  wanted.set(planId);
}

/** The person is doing something else: not over it, nor after it. Every sheet calls it as it opens. */
export function dropReview() {
  wanted.set(null);
}

/** For Semana: `focused`, it's the screen in front. */
export function useReviewAsk(planId: string, focused: boolean) {
  const asking = useStore(wanted, null) === planId;
  /** The week that was already on screen: planned from Vos, it waits for Semana to come up. */
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!asking) return;
    if (!focused) {
      if (shown.current === planId) dropReview();
      return;
    }
    shown.current = planId;
    const t = setTimeout(() => {
      dropReview();
      ask().catch(warnInDev("no pudimos pedir la reseña"));
    }, REVIEW_DELAY_MS);
    const sub = RNAppState.addEventListener("change", (state) => {
      if (state !== "active") dropReview();
    });
    return () => {
      clearTimeout(t);
      sub.remove();
    };
  }, [asking, focused, planId]);
}

async function ask() {
  const last = Number(await AsyncStorage.getItem(STORAGE_KEYS.reviewAsked));
  if (last && Date.now() - last < REVIEW_EVERY_MS) return;
  if (!(await StoreReview.isAvailableAsync())) return;
  persist(STORAGE_KEYS.reviewAsked, String(Date.now()));
  await StoreReview.requestReview();
}
