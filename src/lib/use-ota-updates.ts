// Apply OTAs sooner. expo-updates checks on every cold launch (checkAutomatically
// ON_LOAD, fallbackToCacheTimeout 0) and applies on the next one, but iOS rarely
// cold-starts a recently used app, so testers sat on old JS for days. Here we
// also check when the app comes back to the foreground (at most every 30 min)
// and reload into a downloaded update after ≥10 min away, never mid-task.
// Decisions live in ota-policy.ts (pure, tested).

import { usePathname } from "expo-router";
import * as Updates from "expo-updates";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { isMidTask } from "./mid-task";
import { onForeground } from "./ota-policy";

const ENABLED = !__DEV__ && Updates.isEnabled;

async function checkAndFetch(): Promise<boolean> {
  const check = await Updates.checkForUpdateAsync();
  if (!check.isAvailable) return false;
  const fetched = await Updates.fetchUpdateAsync();
  return fetched.isNew;
}

/** Mount once, in the root layout. A no-op in development and when expo-updates is off. */
export function useOtaUpdates() {
  // Also reflects the download started by the launch check.
  const { isUpdatePending } = Updates.useUpdates();
  const pathname = usePathname();
  const live = useRef({ isUpdatePending, pathname });
  useEffect(() => {
    live.current = { isUpdatePending, pathname };
  }, [isUpdatePending, pathname]);

  useEffect(() => {
    if (!ENABLED) return;
    let lastCheckAt: number | null = Date.now(); // the launch check just ran
    let backgroundedAt: number | null = null;
    let checking = false;
    let fetched = false;
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "background") {
        backgroundedAt = Date.now();
        return;
      }
      if (next !== "active") return;
      const now = Date.now();
      const action = onForeground({
        now,
        lastCheckAt,
        backgroundedAt,
        updatePending: live.current.isUpdatePending || fetched,
        busyChecking: checking,
        midTask: isMidTask(),
        pathname: live.current.pathname,
      });
      backgroundedAt = null;
      if (action === "reload") {
        Updates.reloadAsync().catch((e: unknown) => console.warn("[ota] reloadAsync", e));
      } else if (action === "check") {
        lastCheckAt = now;
        checking = true;
        checkAndFetch()
          .then((isNew) => {
            if (isNew) fetched = true;
          })
          .catch((e: unknown) => console.warn("[ota] check/fetch", e))
          .finally(() => {
            checking = false;
          });
      }
    });
    return () => sub.remove();
  }, []);
}
