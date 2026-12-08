// The promo feed on the phone: the last one downloaded (AsyncStorage), else
// the snapshot bundled with each OTA (src/data/promos-snapshot.json), and a
// refresh at launch and when the app comes back after 6 h (If-None-Match, so
// an unchanged feed costs a 304). A failed download keeps what we have; the
// 72 h rule (feed-schema.ts) decides what may still be said with it.
//
// The feed is published by the pipeline on the Pi (services/promos), see
// docs/PROMOS.md §5.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect } from "react";
import { AppState } from "react-native";
import snapshotRaw from "@/data/promos-snapshot.json";
import { forget, persist, STORAGE_KEYS } from "../storage";
import { createStore, useStore } from "../store";
import { sanitizeFeed } from "./feed-schema";
import type { Issuer, PromoFeed } from "./types";

/** About ten times today's feed (≈ 100 kB). */
export const MAX_FEED_CHARS = 1_000_000;
export const FEED_URL = "https://keepet-pi.taile52de6.ts.net:10000/promos/v1.json";
/** Root the feed's relative paths hang from (`Issuer.logo` = "logos/bna.png"). */
const FEED_BASE = new URL(FEED_URL).origin + "/";
/** Asked again after this long (at launch or back in the foreground). */
export const FEED_TTL_MS = 6 * 3600_000;
/** After a failed attempt, wait this long before trying again. */
const RETRY_MS = 15 * 60_000;
const TIMEOUT_MS = 12_000;
const KEY = STORAGE_KEYS.promosFeed;

export type FeedSource = "red" | "guardado" | "snapshot";

export interface FeedState {
  feed: PromoFeed;
  source: FeedSource;
  /** Last time the server confirmed it (200 or 304), epoch ms. 0 = never. */
  checkedAt: number;
  etag?: string;
}

const EMPTY_FEED: PromoFeed = { schema: 1, generatedAt: new Date(0).toISOString(), staleAfter: new Date(0).toISOString(), sources: [], issuers: [], promos: [] };
const SNAPSHOT: PromoFeed = sanitizeFeed(snapshotRaw) ?? EMPTY_FEED;

const store = createStore<FeedState>({ feed: SNAPSHOT, source: "snapshot", checkedAt: 0 });
let restored: Promise<void> | null = null;
let inflight: Promise<void> | null = null;
let lastAttempt = -Infinity;

function set(next: FeedState, save: boolean) {
  store.set(next);
  if (save && next.source !== "snapshot") {
    persist(KEY, JSON.stringify({ feed: next.feed, etag: next.etag, checkedAt: next.checkedAt }));
  }
}

const newer = (a: PromoFeed, b: PromoFeed) => Date.parse(a.generatedAt) > Date.parse(b.generatedAt);

/** Load the saved feed (once). A bundled snapshot newer than it wins (an OTA can ship a fresher one). Never throws. */
export function restorePromoFeed(): Promise<void> {
  restored ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (!raw) return;
      const saved = JSON.parse(raw) as { feed?: unknown; etag?: unknown; checkedAt?: unknown };
      const feed = sanitizeFeed(saved.feed);
      if (!feed || !newer(feed, SNAPSHOT) || newer(store.get().feed, feed)) return;
      set({ feed, source: "guardado", checkedAt: typeof saved.checkedAt === "number" ? saved.checkedAt : 0, ...(typeof saved.etag === "string" ? { etag: saved.etag } : {}) }, false);
    })
    .catch(() => {
      forget(KEY);
    });
  return restored;
}

/**
 * Ask the server for a newer feed when the one we have is older than 6 h (or
 * always, with `force`: "Reintentar"). Concurrent calls share one request.
 * Resolves when done; never throws.
 */
export function refreshPromoFeed({ force = false, now = Date.now() } = {}): Promise<void> {
  if (inflight) return inflight;
  const { checkedAt } = store.get();
  if (!force && ((checkedAt > 0 && now - checkedAt < FEED_TTL_MS) || now - lastAttempt < RETRY_MS)) return Promise.resolve();
  lastAttempt = now;
  inflight = (async () => {
    await restorePromoFeed();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const { source, etag: sentEtag } = store.get();
      const sameFeed = source !== "snapshot" && sentEtag;
      const res = await fetch(FEED_URL, { headers: { Accept: "application/json", ...(sameFeed ? { "If-None-Match": sameFeed } : {}) }, signal: ctrl.signal });
      if (res.status === 304) {
        set({ ...store.get(), checkedAt: Date.now() }, true);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // Stored and parsed again at every launch: a feed far bigger than ours is refused before parsing.
      const declared = Number(res.headers.get("content-length"));
      if (declared > MAX_FEED_CHARS) throw new Error("feed demasiado grande");
      const text = await res.text();
      if (text.length > MAX_FEED_CHARS) throw new Error("feed demasiado grande");
      const feed = sanitizeFeed(JSON.parse(text));
      if (!feed) throw new Error("feed inválido");
      // A cache somewhere served an older copy: keep ours, but it was checked.
      const cur = store.get();
      if (newer(cur.feed, feed)) {
        set({ ...cur, checkedAt: Date.now() }, cur.source !== "snapshot");
        return;
      }
      const etag = res.headers.get("etag") ?? undefined;
      set({ feed, source: "red", checkedAt: Date.now(), ...(etag ? { etag } : {}) }, true);
    } catch (e) {
      console.warn("[promos] no pudimos actualizar el feed", e instanceof Error ? e.message : e);
    } finally {
      clearTimeout(timer);
      inflight = null;
    }
  })();
  return inflight;
}

export function getPromoFeed(): FeedState {
  return store.get();
}

export function usePromoFeed(): FeedState {
  return useStore(store);
}

/** Mount once in the root layout: restore, refresh at launch and when the app comes back to the foreground. */
export function usePromoFeedSync() {
  useEffect(() => {
    restorePromoFeed().then(() => refreshPromoFeed());
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") refreshPromoFeed();
    });
    return () => sub.remove();
  }, []);
}

/** The feed's issuers, with the snapshot's as a fallback for any id the feed doesn't describe. */
export function issuerMap(feed: PromoFeed): Map<string, Issuer> {
  const map = new Map(SNAPSHOT.issuers.map((i) => [i.id, i]));
  for (const i of feed.issuers) map.set(i.id, i);
  return map;
}

/** Remote logo of an issuer (the pipeline publishes them next to the feed). */
export function logoUrl(issuer: Pick<Issuer, "logo">): string | null {
  return issuer.logo ? FEED_BASE + issuer.logo : null;
}

/** "Borrar mis datos" and tests: back to the bundled snapshot. */
export function resetPromoFeed() {
  restored = null;
  inflight = null;
  lastAttempt = -Infinity;
  store.set({ feed: SNAPSHOT, source: "snapshot", checkedAt: 0 });
}

export const BUNDLED_SNAPSHOT = SNAPSHOT;
