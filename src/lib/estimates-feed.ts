// The weekly estimates feed on the phone (estimates.ts says what it is): the last one
// downloaded (AsyncStorage), loaded at launch before the first frame, and a refresh at
// launch and when the app comes back after 24 h (If-None-Match, so an unchanged feed
// costs a 304). A new one is used from the next launch: changing prices under someone
// answering the budget, or with their week on screen, would move what they already saw.
// A failed download keeps what we have; without any, the bundled prices.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { ingredientsById } from "./catalog";
import { applyEstimates, sanitizeEstimates, type EstimatesFeed } from "./estimates";
import { forget, persist, STORAGE_KEYS } from "./storage";

export const ESTIMATES_URL = "https://keepet-pi.taile52de6.ts.net:10000/estimates/v1.json";
/** Asked again after this long (at launch or back in the foreground). The feed changes once a week. */
export const ESTIMATES_TTL_MS = 24 * 3600_000;
/** After a failed attempt, wait this long before trying again. */
const RETRY_MS = 30 * 60_000;
const TIMEOUT_MS = 12_000;
/** Older than this, the bundled prices of a recent update are the better guess. */
export const ESTIMATES_MAX_AGE_MS = 45 * 24 * 3600_000;
/** Today's feed is ~3 KB. */
const MAX_CHARS = 100_000;
const KEY = STORAGE_KEYS.estimates;

interface Saved {
  feed: EstimatesFeed;
  etag?: string;
  /** Last time the server confirmed it (200 or 304), epoch ms. */
  checkedAt: number;
}

let current: Saved | null = null;
let restored: Promise<void> | null = null;
let inflight: Promise<void> | null = null;
let lastAttempt = -Infinity;

/** Keep it for the next launch. */
function keep(next: Saved) {
  current = next;
  persist(KEY, JSON.stringify(next));
}

/** Load the saved feed (once). Never throws. */
export function restoreEstimates(): Promise<void> {
  restored ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (!raw || current) return;
      const saved = JSON.parse(raw) as Partial<Record<keyof Saved, unknown>>;
      const feed = sanitizeEstimates(saved.feed, ingredientsById);
      if (!feed) throw new Error("estimados guardados inválidos");
      current = { feed, checkedAt: typeof saved.checkedAt === "number" ? saved.checkedAt : 0, ...(typeof saved.etag === "string" ? { etag: saved.etag } : {}) };
      if (Date.now() - Date.parse(feed.generatedAt) < ESTIMATES_MAX_AGE_MS) applyEstimates(feed);
    })
    .catch(() => {
      forget(KEY);
    });
  return restored;
}

/** Ask for a newer feed when ours is older than ESTIMATES_TTL_MS. Concurrent calls share one request. Never throws. */
export function refreshEstimates({ now = Date.now() } = {}): Promise<void> {
  if (inflight) return inflight;
  const checkedAt = current?.checkedAt ?? 0;
  if ((checkedAt > 0 && now - checkedAt < ESTIMATES_TTL_MS) || now - lastAttempt < RETRY_MS) return Promise.resolve();
  lastAttempt = now;
  inflight = (async () => {
    await restoreEstimates();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const etag = current?.etag;
      const res = await fetch(ESTIMATES_URL, { headers: { Accept: "application/json", ...(etag ? { "If-None-Match": etag } : {}) }, signal: ctrl.signal });
      if (res.status === 304 && current) {
        keep({ ...current, checkedAt: Date.now() });
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.length > MAX_CHARS) throw new Error("demasiado grande");
      const feed = sanitizeEstimates(JSON.parse(text), ingredientsById);
      // A date ahead of ours would outlive every feed that comes after it.
      if (!feed || Date.parse(feed.generatedAt) > Date.now() + 24 * 3600_000) throw new Error("feed inválido");
      // A cache somewhere served an older copy: keep ours, but it was checked.
      if (current && Date.parse(current.feed.generatedAt) > Date.parse(feed.generatedAt)) {
        keep({ ...current, checkedAt: Date.now() });
        return;
      }
      const newEtag = res.headers.get("etag") ?? undefined;
      keep({ feed, checkedAt: Date.now(), ...(newEtag ? { etag: newEtag } : {}) });
    } catch (e) {
      console.warn("[estimados] no pudimos actualizar", e instanceof Error ? e.message : e);
    } finally {
      clearTimeout(timer);
      inflight = null;
    }
  })();
  return inflight;
}

/** Tests: forget everything, back to the bundled prices. */
export function resetEstimates() {
  current = null;
  restored = null;
  inflight = null;
  lastAttempt = -Infinity;
  applyEstimates(null);
}
