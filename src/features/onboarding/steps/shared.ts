// What every onboarding step gets, and their shared entrance.

import { FadeIn, ReduceMotion } from "react-native-reanimated";
import type { Draft } from "../draft";

export interface StepProps {
  d: Draft;
  set: (patch: Partial<Draft>) => void;
  /** Validation message, shown only after the person tried to continue. */
  error?: string | null;
  /** Bumped on every blocked "Continuar": the step focuses the field that needs fixing. */
  attempt?: number;
  /** Scrolls the focused field to the top of the step, with room under it for its results (see reveal.ts). */
  reveal?: () => void;
  /** The table is on screen (the first run): it already says what the answer adds up to. */
  table?: boolean;
  /** One step edited from Vos (the week already exists). */
  editing?: boolean;
  /** "Hoy" for promos (promoDay of `now`): the payment and store steps count "esta semana" from the same day. */
  today: string;
  /** When this step opened (ms): what the feed's freshness is measured against. */
  now: number;
}

export const fadeIn = FadeIn.duration(240).reduceMotion(ReduceMotion.System);
