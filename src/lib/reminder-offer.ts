// Offering the meal reminders where they make sense, once. They are off by
// default and Vos › «Avisos de la semana» is their home; besides that, the app
// offers them right after the week's cart reached the store («¿Llegó todo?» ›
// «Sí, ya está», handoff-followup.ts) and in a quiet line at the end of Semana.
// Never when they're on, when the person already used the switch in Vos (on or
// off), when the OS permission is denied, or once they answered the offer
// («Activar avisos» or «Ahora no»): Vos remains the place.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { AppState as RNAppState } from "react-native";
import { enableReminders, getReminderPermission, type ReminderPermission, useRemindersEnabled } from "./notifications";
import { persist, STORAGE_KEYS } from "./storage";
import { createStore, useStore } from "./store";
import type { PlannedMeal } from "./types";

export interface OfferInputs {
  /** The reminders switch (null while it loads). */
  enabled: boolean | null;
  /** The switch was ever set (from Vos or from an offer): null while it loads. */
  chosen: boolean | null;
  /** The OS permission (null until read). */
  permission: ReminderPermission | null;
  /** The person already answered the offer (null while it loads). */
  answered: boolean | null;
}

/** Whether to offer the reminders now. Anything still loading means no. */
export function canOfferReminders({ enabled, chosen, permission, answered }: OfferInputs): boolean {
  if (enabled !== false || chosen !== false || answered !== false) return false;
  return permission === "undetermined" || permission === "granted";
}

/**
 * What they get, concretely: the same reminders as Vos › «Avisos de la semana»
 * (notifications.ts), for the meals this week cooks. Lunches cooked that day get
 * theirs at 10:30; leftovers don't.
 */
export function pitchText(meals: readonly Pick<PlannedMeal, "meal" | "fromLeftovers">[]): string {
  const cooks = (m: PlannedMeal["meal"]) => meals.some((x) => x.meal === m && !x.fromLeftovers);
  const lunch = cooks("almuerzo");
  const dinner = cooks("cena") || !lunch;
  const next = "El día antes de que termine la semana, te recordamos planear la que viene. Y si tu banco tiene un descuento en tu súper, te avisamos el día anterior.";
  if (lunch && dinner) return `A las 10:30 te decimos qué toca almorzar y a las 18, qué cocinar a la noche; si hay que sacar algo del freezer, te avisamos a la mañana. ${next}`;
  if (lunch) return `A las 10:30 te decimos qué toca almorzar. ${next}`;
  return `A las 18 te decimos qué toca cocinar, y a la mañana, si hay que sacar algo del freezer. ${next}`;
}

// ---------------------------------------------------------------------------
// "Already answered", persisted.

const KEY = STORAGE_KEYS.remindersOffer;
const answeredStore = createStore<boolean | null>(null);
let loading: Promise<void> | null = null;
/** Bumped by every reset: a read started before it never writes its (old) value after it, and mounted offers read again. */
const generation = createStore(0);

function loadAnswered() {
  const gen = generation.get();
  loading ??= AsyncStorage.getItem(KEY)
    .then((v) => {
      if (gen === generation.get() && answeredStore.get() === null) answeredStore.set(v === "1");
    })
    .catch(() => {
      if (gen === generation.get()) answeredStore.set(true);
    });
  return loading;
}

/** The offer was answered: never again (Vos remains the place). */
export function markReminderOfferAnswered() {
  answeredStore.set(true);
  persist(KEY, "1");
}

/** «Borrar mis datos» (and tests): as if the app had just been installed. Mounted offers read it again. */
export function resetReminderOffer() {
  loading = null;
  answeredStore.set(null);
  generation.set((g) => g + 1);
}

/** Whether the reminders preference was ever written (Vos or an offer). */
async function remindersChosen(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(STORAGE_KEYS.reminders)) !== null;
  } catch {
    return true;
  }
}

/**
 * The offer for one screen: `offer` says whether to show it, `accept` turns the
 * reminders on (asking the OS, the same as the switch in Vos) and `dismiss` is
 * «Ahora no». Both answer the offer for good. Nothing is read while `active` is
 * false (a sheet that isn't asking yet).
 */
export function useReminderOffer(active = true) {
  const enabled = useRemindersEnabled();
  const answered = useStore(answeredStore, true);
  const [permission, setPermission] = useState<ReminderPermission | null>(null);
  const [chosen, setChosen] = useState<boolean | null>(null);

  // After a reset («Borrar mis datos») the effect reads everything afresh.
  const gen = useStore(generation);
  useEffect(() => {
    if (!active) return;
    let live = true;
    // Only for the current generation (a stale effect never starts a read).
    if (gen === generation.get()) loadAnswered();
    const check = () => {
      getReminderPermission().then((p) => live && setPermission(p));
      remindersChosen().then((ch) => live && setChosen(ch));
    };
    check();
    // Back from Ajustes (or from the store), the permission may have changed.
    const sub = RNAppState.addEventListener("change", (st) => {
      if (st === "active") check();
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, [enabled, active, gen]);

  const offer = active && canOfferReminders({ enabled, chosen, permission, answered });

  const accept = async (): Promise<ReminderPermission> => {
    markReminderOfferAnswered();
    const res = await enableReminders();
    setPermission(res);
    return res;
  };

  // Everything read: `offer` is the real answer, not a "no" while loading.
  const decided = enabled !== null && (enabled || (chosen !== null && answered !== null && permission !== null));

  return { offer, decided, accept, dismiss: markReminderOfferAnswered };
}
