// Every AsyncStorage key the app writes, in one place. All start with
// STORAGE_PREFIX, so "Borrar mis datos" (wipe.ts) can remove them all, plus
// any key an older bundle left behind under the same prefix.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { warnInDev } from "./log";

export const STORAGE_PREFIX = "que-como:";

export const STORAGE_KEYS = {
  /** App state: { v, data, mirrorSum } (app-state.ts). */
  state: "que-como:state",
  /** The bare v1 state, mirrored on every write for OTA rollbacks. */
  legacyState: "que-como:v1",
  /** Wallet and cap usage on their own, for bundles before v5. */
  wallet: "que-como:wallet",
  /** Onboarding in progress. */
  draft: "que-como:draft",
  /** Vos › Apariencia. */
  theme: "que-como:theme",
  /** Meal reminders on/off. */
  reminders: "que-como:reminders",
  /** The reminders offer was answered (reminder-offer.ts): never shown again. */
  remindersOffer: "que-como:reminders-offer",
  /** What reminders were scheduled, and so which already went out (reminder-schedule.ts). */
  remindersLog: "que-como:reminders-log",
  /** Resolved cart lines. */
  carts: "que-como:carts:v2",
  /** Cart cache of older bundles: only ever removed. */
  legacyCarts: "que-como:carts",
  /** Products picked by hand, per store. */
  chosenProducts: "que-como:chosen-products",
  /** La Anónima: when its pages were asked for lately, and until when it isn't asked (stores/laanonima.ts). */
  laAnonimaLimit: "que-como:laanonima-limit",
  /** The last promos feed downloaded. */
  promosFeed: "que-como:promos:feed",
  /** The last weekly estimates feed downloaded (estimates-feed.ts). */
  estimates: "que-como:estimates",
  /** Reported promos, dismissed cards and the promo reminder. */
  promosLocal: "que-como:promos:local",
  /** Coto opens without the saved login (set by wipeAll after removing the rest: coto-session.ts). */
  cotoPrivate: "que-como:coto-privado",
  /** Anonymous analytics id, first-open date and weeks planned (analytics/client.ts): a wipe makes a new user. */
  analytics: "que-como:analytics",
  /** Analytics events not sent yet. */
  analyticsQueue: "que-como:analytics:queue",
  /** The PMF question was answered or put off (pmf-survey.ts). */
  pmfSurvey: "que-como:pmf-survey",
  /** When the App Store review was last asked for, in epoch ms (store-review.ts). */
  reviewAsked: "que-como:review-asked",
} as const;

/**
 * Keys «Borrar mis datos» keeps: outside STORAGE_PREFIX on purpose, so wipeAll never removes them.
 * Only for choices about the app itself, not the person's data.
 */
export const SURVIVES_WIPE = {
  /**
   * Vos › «Compartir datos de uso» turned off ("1"). Someone who said no to analytics and then
   * wipes their data must not start being measured again as a "new user".
   */
  analyticsOptOut: "que-como-keep:analytics-opt-out",
} as const;

/** Raw values we couldn't read: `que-como:backup:<epoch ms>`. */
export const BACKUP_PREFIX = `${STORAGE_PREFIX}backup:`;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

/** Write in the background; a failure only warns in development. */
export function persist(key: StorageKey, value: string) {
  AsyncStorage.setItem(key, value).catch(warnInDev(`no pudimos guardar ${key}`));
}

/** Remove in the background; a failure only warns in development. */
export function forget(key: StorageKey) {
  AsyncStorage.removeItem(key).catch(warnInDev(`no pudimos borrar ${key}`));
}
