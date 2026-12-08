// "Borrar mis datos": leave the phone as if Qué Como had just been installed.
// Used by Vos and by the error screen's "empezar de nuevo".

import AsyncStorage from "@react-native-async-storage/async-storage";
import { flushAnalytics, persistAnalyticsNow, resetAnalyticsIdentity, takeFirstOpen, track } from "./analytics";
import { resetState } from "./app-state";
import { resetCartCache } from "./cart-client";
import { markCotoPrivate } from "./coto-session";
import { resetFollowUp } from "./handoff-followup";
import { disableReminders, setExtraReminders } from "./notifications";
import { resetPromoFeed } from "./promos/feed";
import { resetPmfSurvey } from "./pmf-survey";
import { resetPromoLocal } from "./promos/local";
import { resetReminderOffer } from "./reminder-offer";
import { clearStoreCaches } from "./stores";
import { STORAGE_KEYS, STORAGE_PREFIX } from "./storage";
import { clearCompareAsked, clearHistory } from "./ui-store";
import { setAppearance } from "@/theme";

/**
 * Remove every key in STORAGE_KEYS and anything else under `que-como:` (state
 * backups, keys of older bundles), and clear what is
 * held in memory. Scheduled reminders are cancelled first, since they name
 * dishes from the deleted week.
 *
 * The Coto login lives in WebKit's persistent data store (Android: CookieManager),
 * which JS can't clear: from the wipe on, the Coto screen opens in a private
 * (incognito) store instead (coto-session.ts), so the next person never finds
 * the previous Coto account logged in. The cost: logging in to Coto each time.
 *
 * TODO(coto-logout): actually delete the old cookies. Needs a native module
 * (`@react-native-cookies/cookies` with `CookieManager.clearAll(true)`, or a
 * small Expo module calling WKWebsiteDataStore.removeData): `npx expo install`,
 * version bump, `pnpm fingerprint:write` and a new build. Then the private
 * mode can go.
 */
/** How long the wipe waits for «Data Wiped» to leave: a dead network must not hold it up. */
const ANALYTICS_FLUSH_MS = 1500;

/**
 * Analytics: «Data Wiped» is sent first (best effort, at most ANALYTICS_FLUSH_MS), then the anonymous
 * id and first-open date rotate, so the phone counts as a new user. The opt-out choice in Vos stays
 * (storage.ts › SURVIVES_WIPE).
 */
export async function wipeAll(source: "vos" | "error_screen" = "vos"): Promise<void> {
  track("Data Wiped", { source });
  await flushAnalytics(ANALYTICS_FLUSH_MS);
  await disableReminders({ keepAsked: false }).catch((e: unknown) => console.warn("[wipe] recordatorios", e));
  resetState();
  setExtraReminders("promo-dia", []);
  setExtraReminders("promo-pedido", []);
  resetPromoLocal();
  resetPromoFeed();
  resetCartCache();
  clearStoreCaches();
  clearHistory();
  clearCompareAsked();
  await setAppearance("system");
  const stored = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(STORAGE_PREFIX));
  await AsyncStorage.multiRemove([...new Set<string>([...Object.values(STORAGE_KEYS), ...stored])]);
  await resetAnalyticsIdentity();
  // After the keys are gone, so the offer reloads as unanswered.
  resetReminderOffer();
  resetPmfSurvey();
  // «¿Llegó todo?» was about a week that no longer exists.
  resetFollowUp();
  // Written back on purpose: Coto keeps opening without the old login (coto-session.ts).
  await markCotoPrivate().catch((e: unknown) => console.warn("[wipe] coto", e));
  // The new id opens the activation funnel now, before its onboarding (Vos goes back to the welcome
  // without a reload; after the error screen's reload, the cold App Opened finds it already spent).
  track("App Opened", { is_first_open: takeFirstOpen(), source: "reset", has_plan: false });
  // Saved before returning: the error screen reloads right after, and the queue only lives in memory until then.
  await persistAnalyticsNow();
}
