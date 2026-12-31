// Launch: fonts, the saved state and caches, the splash, the native root color,
// and the background jobs that start with the app (reminders, OTA updates).
// The root layout (src/app/_layout.tsx) only renders once `ready`.

// One file per weight: the package index requires all 18 TTFs (thin…black, italics), and every
// required asset ships in the binary and the update manifest. These are the five the type roles use.
import { HankenGrotesk_400Regular } from "@expo-google-fonts/hanken-grotesk/400Regular";
import { HankenGrotesk_500Medium } from "@expo-google-fonts/hanken-grotesk/500Medium";
import { HankenGrotesk_600SemiBold } from "@expo-google-fonts/hanken-grotesk/600SemiBold";
import { HankenGrotesk_700Bold } from "@expo-google-fonts/hanken-grotesk/700Bold";
import { HankenGrotesk_800ExtraBold } from "@expo-google-fonts/hanken-grotesk/800ExtraBold";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import * as SystemUI from "expo-system-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Networking, Platform } from "react-native";
import { analyticsAppStateChanged, initAnalytics, takeFirstOpen, track } from "@/lib/analytics";
import { flushState, getState, hydrateAppState } from "@/lib/app-state";
import { restoreCarts } from "@/lib/cart-client";
import { refreshEstimates, restoreEstimates } from "@/lib/estimates-feed";
import { warnInDev } from "@/lib/log";
import { useMealReminders } from "@/lib/notifications";
import { restorePromoFeed } from "@/lib/promos/feed";
import { restorePromoLocal } from "@/lib/promos/local";
import { restoreChosenProducts } from "@/lib/stores";
import { useOtaUpdates } from "@/lib/use-ota-updates";
import { loadAppearance } from "@/theme";

/** Hide the splash this long after `ready` even if the first layout never reports. */
const SPLASH_SAFETY_MS = 1500;
/** The launch redirect from "/" into the tabs happens under the splash: no fade for that first hop. */
const FIRST_HOP_MS = 700;

// Runs at import, before the first render: the splash stays until the app has laid out.
// It can already be hidden (a fast refresh): nothing to do then.
SplashScreen.preventAutoHideAsync().catch(() => {});
// Dissolve into the first screen instead of cutting to it.
SplashScreen.setOptions({ fade: true, duration: 250 });

/** Analytics start once the saved state is in: a phone that had the app before keeps its weeks and its age. */
let analyticsStarted = false;
function startAnalytics() {
  // Once per launch (the mount effect runs twice in development's strict mode).
  if (analyticsStarted) return;
  analyticsStarted = true;
  const seed = () => {
    const st = getState();
    const weeks = [...(st.plan ? [st.plan] : []), ...st.history];
    const oldest = Math.min(...weeks.map((w) => Date.parse(w.createdAt)).filter(Number.isFinite));
    return { usedBefore: !!st.profile || weeks.length > 0, weeks: weeks.length, ...(Number.isFinite(oldest) ? { oldestWeekAt: oldest } : {}) };
  };
  initAnalytics(seed).then(() => track("App Opened", { is_first_open: takeFirstOpen(), source: "cold", has_plan: !!getState().plan }));
}

/**
 * `ready` once fonts and the saved state are in. `hideSplash` goes on the root
 * view's onLayout; `booting` stays true for the first hop into the tabs.
 */
export function useBoot(background: string) {
  const [fontsLoaded, fontError] = useFonts({
    HankenGrotesk_400Regular,
    HankenGrotesk_500Medium,
    HankenGrotesk_600SemiBold,
    HankenGrotesk_700Bold,
    HankenGrotesk_800ExtraBold,
  });
  const [stateReady, setStateReady] = useState(false);

  useEffect(() => {
    // The first frame needs the state and the small caches; the saved carts (up to ~500 KB) and promo
    // feed (~100 KB) load alongside and fill in when ready (useCart waits for the carts before fetching).
    // The estimates feed (~3 KB) too: the first totals already use this week's prices.
    Promise.all([loadAppearance(), hydrateAppState(), restoreChosenProducts(), restorePromoLocal(), restoreEstimates()]).finally(() => {
      setStateReady(true);
      startAnalytics();
      refreshEstimates();
    });
    restoreCarts();
    restorePromoFeed();
    // The Coto WebView used to run with sharedCookiesEnabled, which copied its cookies (the HttpOnly
    // session too) into the native jar the app's fetch reads. Nothing the app fetches needs a cookie,
    // so empty that jar; the Coto login lives in WebKit's own store and is untouched.
    if (Platform.OS === "ios") Networking.clearCookies(() => {});
    // iOS stops timers in the background: a change made right before leaving must not wait for its debounce.
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") flushState();
      else refreshEstimates();
      // Back after 30 minutes or more away: a new visit (retention counts these).
      if (analyticsAppStateChanged(s)) track("App Opened", { is_first_open: takeFirstOpen(), source: "foreground", has_plan: !!getState().plan });
    });
    return () => sub.remove();
  }, []);

  const ready = (fontsLoaded || !!fontError) && stateReady;
  useMealReminders(ready);
  useOtaUpdates();

  // The native root view (behind every React view, visible in gaps and during
  // fades) follows the palette; app.json can only hold one static color, and
  // white shows through in dark mode otherwise.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(background).catch(warnInDev("no pudimos pintar el fondo nativo"));
  }, [background]);

  // Hide the splash once the first frame of the app has laid out (not merely
  // when state is ready), so there is no empty frame between splash and screen.
  const splashHidden = useRef(false);
  const [booting, setBooting] = useState(true);
  const hideSplash = useCallback(() => {
    if (splashHidden.current) return;
    splashHidden.current = true;
    requestAnimationFrame(() => {
      SplashScreen.hideAsync().catch(warnInDev("no pudimos ocultar el splash"));
      // A returning user is redirected from "/" into the tabs at launch; that
      // first hop shouldn't fade in under the splash (see the (tabs) screen).
      setTimeout(() => setBooting(false), FIRST_HOP_MS);
    });
  }, []);
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(hideSplash, SPLASH_SAFETY_MS); // safety net if onLayout never fires
    return () => clearTimeout(t);
  }, [ready, hideSplash]);

  return { ready, booting, hideSplash };
}
