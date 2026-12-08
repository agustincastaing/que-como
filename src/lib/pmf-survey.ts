// The product–market-fit question (Sean Ellis): «¿Cómo te sentirías si ya no
// pudieras usar Qué Como?», asked once per install in a quiet card at the end
// of Semana (features/pmf/PmfCard.tsx), only after the person had a real week:
// two weeks planned, or a cart sent and a week since the first open. «Ahora no»
// puts it off for PMF_SNOOZE_MS; an answer ends it for good. Never while the
// person has analytics off in Vos, nor in a bundle without a token (the answer
// would go nowhere).

import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { analyticsFacts, type PmfAnswer, track, useAnalyticsSending } from "./analytics";
import { persist, STORAGE_KEYS } from "./storage";
import { createStore, useStore } from "./store";

const DAY_MS = 86_400_000;
export const PMF_SNOOZE_MS = 14 * DAY_MS;
/** With a cart sent, the question waits this long after the first open. */
export const PMF_MIN_AGE_MS = 7 * DAY_MS;
export const PMF_MIN_WEEKS = 2;

export interface PmfState {
  answer?: PmfAnswer;
  /** Epoch ms of the last «Ahora no». */
  dismissedAt?: number;
}

export interface PmfFacts {
  firstOpenAt: number;
  weeksPlanned: number;
  lastCartSentAt: number | null;
}

/** Whether to ask now. Anything unknown (still loading) means no. */
/** `sending`: events can leave (a token, not development, the Vos switch on): otherwise the answer would go nowhere. */
export function canAskPmf({ state, facts, sending, now }: { state: PmfState | null; facts: PmfFacts | null; sending: boolean; now: number }): boolean {
  if (!state || !facts || !sending || state.answer) return false;
  if (state.dismissedAt !== undefined && now - state.dismissedAt < PMF_SNOOZE_MS) return false;
  if (facts.weeksPlanned >= PMF_MIN_WEEKS) return true;
  return facts.lastCartSentAt !== null && now - facts.firstOpenAt >= PMF_MIN_AGE_MS;
}

// ---------------------------------------------------------------------------
// Persisted state

const KEY = STORAGE_KEYS.pmfSurvey;
const store = createStore<PmfState | null>(null);
let loading: Promise<void> | null = null;

function parse(raw: string | null): PmfState {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as PmfState;
    return { ...(typeof v.answer === "string" ? { answer: v.answer } : {}), ...(typeof v.dismissedAt === "number" ? { dismissedAt: v.dismissedAt } : {}) };
  } catch {
    return {};
  }
}

function load() {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (store.get() === null) store.set(parse(raw));
    })
    // Unreadable: as if answered, so a broken key never nags.
    .catch(() => store.set({ answer: "no_uso" }));
  return loading;
}

function save(next: PmfState) {
  store.set(next);
  persist(KEY, JSON.stringify(next));
}

/** The person answered: tracked, and never asked again. */
export function answerPmf(answer: PmfAnswer) {
  track("PMF Survey Answered", { answer });
  save({ ...(store.get() ?? {}), answer });
}

/** «Ahora no»: asked again in PMF_SNOOZE_MS. */
export function dismissPmf(now = Date.now()) {
  save({ ...(store.get() ?? {}), dismissedAt: now });
}

/** «Borrar mis datos» (and tests): read again from storage. */
export function resetPmfSurvey() {
  loading = null;
  store.set(null);
}

/** Whether the card may show (false while anything loads). */
export function usePmfEligible(): boolean {
  const state = useStore(store, null);
  const sending = useAnalyticsSending();
  useEffect(() => {
    load();
  }, []);
  // The moment Semana opened: the card is decided once per visit (a mount of Semana), so a week
  // planned while Semana is open makes it eligible from the next visit or launch, never mid-task.
  const [now] = useState(() => Date.now());
  return canAskPmf({ state, facts: analyticsFacts(), sending, now });
}
