// Product analytics (Mixpanel, over HTTP: client.ts). What we measure and why:
// docs/ANALITICA.md. Call sites import from here:
//
//   track("Meal Swapped", { from_recipe, to_recipe, day, meal, source })
//
// The event name and its properties are checked against the catalog (events.ts).

import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { Platform } from "react-native";
import { getState } from "../app-state";
import { flushAnalytics, persistAnalyticsNow, type Props, setSuperPropsProvider, trackRaw } from "./client";
import type { EventName, EventProps, NoProps } from "./events";

export {
  analyticsAppStateChanged,
  analyticsFacts,
  analyticsId,
  countWeekPlanned,
  flushAnalytics,
  initAnalytics,
  isAnalyticsEnabled,
  isAnalyticsSending,
  persistAnalyticsNow,
  noteCartSent,
  readAnalyticsEnabled,
  resetAnalyticsIdentity,
  setAnalyticsEnabled,
  setUserProps,
  setUserPropsOnce,
  takeFirstOpen,
  useAnalyticsEnabled,
  useAnalyticsSending,
} from "./client";
export { EVENT_NAMES, profileSummary, profileUserProps } from "./events";
export type { EventName, EventProps, FollowUpAnswer, PmfAnswer, ProfileSummary, StoreSiteStep } from "./events";

type Args<E extends EventName> = EventProps[E] extends NoProps ? [props?: NoProps] : [props: EventProps[E]];

/**
 * Sent at once instead of waiting for the batch: the moments that decide the KPIs, often right as the
 * app leaves (to the store's site) or its data goes («Borrar mis datos»).
 */
export const URGENT_EVENTS: ReadonlySet<EventName> = new Set<EventName>(["Cart Sent To Store", "Handoff Tapped", "PMF Survey Answered", "Data Wiped"]);

/** Track one event of the catalog. Never throws; nothing leaves in development, without a token or when turned off in Vos. */
export function track<E extends EventName>(name: E, ...[props]: Args<E>) {
  trackRaw(name, (props ?? {}) as Props);
  if (URGENT_EVENTS.has(name)) {
    void persistAnalyticsNow();
    void flushAnalytics();
  }
}

function safe<T>(read: () => T, fallback: T): T {
  try {
    return read() ?? fallback;
  } catch {
    return fallback;
  }
}

const appVersion = safe(() => Constants.expoConfig?.version ?? null, null);
const buildNumber = safe(() => (Platform.OS === "ios" ? Constants.platform?.ios?.buildNumber : String(Constants.platform?.android?.versionCode ?? "")) || null, null);
const channel = safe(() => Updates.channel || (__DEV__ ? "development" : null), "development");
const runtimeVersion = safe(() => Updates.runtimeVersion, null);
const updateId = safe(() => (Updates.isEmbeddedLaunch || !Updates.updateId ? "embedded" : Updates.updateId.slice(0, 8)), "embedded");
const osName = Platform.OS === "ios" ? "iOS" : Platform.OS === "android" ? "Android" : Platform.OS;

/** On every event (docs/ANALITICA.md › Super propiedades); the identity ones come from client.ts. */
setSuperPropsProvider(() => {
  const st = getState();
  const p = st.profile;
  return {
    platform: Platform.OS,
    os_version: String(Platform.Version),
    app_version: appVersion,
    build_number: buildNumber,
    channel,
    runtime_version: runtimeVersion,
    update_id: updateId,
    onboarded: !!p,
    // The store in use; an event's own `store` is the one it is about.
    // Nobody has picked one before the profile: the state's default isn't their answer.
    current_store: p ? st.store : undefined,
    household_size: p ? p.adults + p.kids : undefined,
    $os: osName,
    $app_version_string: appVersion,
  };
});
