// When to check for an OTA and when to apply one, as pure functions
// (use-ota-updates.ts does the I/O). expo-updates already checks on every cold
// launch and applies on the next one; iOS rarely cold-starts a recent app, so
// we also check on foreground and reload at a safe moment.

/** At most one foreground check per this interval (the launch check counts). */
export const CHECK_EVERY_MS = 30 * 60_000;
/** Reload into a downloaded update only after this long in the background: the person has left what they were doing. */
export const RELOAD_AFTER_BACKGROUND_MS = 10 * 60_000;

/** Routes where a restart would throw away work in progress: onboarding, "armando", a recipe being cooked, the list in the aisles. */
export function isMidTaskRoute(pathname: string): boolean {
  return /^\/(empezar|armando|receta|lista)(\/|$)/.test(pathname);
}

export interface ForegroundInput {
  now: number;
  /** Last check (launch or foreground), ms epoch; null if none yet. */
  lastCheckAt: number | null;
  /** When the app went to the background; null if it only went inactive (Control Center, a system alert). */
  backgroundedAt: number | null;
  /** A downloaded update is waiting (useUpdates().isUpdatePending). */
  updatePending: boolean;
  /** A check or download is already running. */
  busyChecking: boolean;
  /** Cooking mode is on (keep-awake held). */
  midTask: boolean;
  pathname: string;
}

export type ForegroundAction = "reload" | "check" | "none";

/** What to do when the app comes back to the foreground. */
export function onForeground(i: ForegroundInput): ForegroundAction {
  if (i.updatePending) {
    const away = i.backgroundedAt === null ? 0 : i.now - i.backgroundedAt;
    const safe = !i.midTask && !isMidTaskRoute(i.pathname);
    return away >= RELOAD_AFTER_BACKGROUND_MS && safe ? "reload" : "none";
  }
  if (i.busyChecking) return "none";
  return i.lastCheckAt === null || i.now - i.lastCheckAt >= CHECK_EVERY_MS ? "check" : "none";
}
