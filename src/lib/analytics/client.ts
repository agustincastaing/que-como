// A small Mixpanel client over its HTTP ingestion API (/track and /engage), with
// no SDK and no native code, so it ships by OTA to the builds already out.
//
// - Never throws and never blocks the UI: every public function swallows its errors.
// - Events go into an in-memory queue (persisted to AsyncStorage, at most
//   QUEUE_MAX, oldest dropped) and leave in batches of BATCH_MAX: every
//   FLUSH_MS while the app is open, as soon as FLUSH_AT are waiting, and when
//   the app goes to the background.
// - A network error, a 5xx or a 429 keeps the batch and tries again later
//   (backoff up to 60 s); any other 4xx, or a 200 that says the batch was
//   invalid, drops it (sending it again would fail the same way).
// - Nothing leaves without a token, in development (events are logged to the
//   console instead) or while the person turned it off in Vos.
// - Anonymous: a random id made on first launch, sent as distinct_id.
//   «Borrar mis datos» rotates it (resetAnalyticsIdentity).

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Updates from "expo-updates";
import { STORAGE_KEYS, SURVIVES_WIPE } from "../storage";
import { createStore, useStore } from "../store";
import type { UserProps, UserPropsOnce } from "./events";

export type PropValue = string | number | boolean | null | readonly string[];
export type Props = Record<string, PropValue | undefined>;

export interface AnalyticsConfig {
  token: string | null;
  apiHost: string;
  /** Send for real: a token and not development. */
  send: boolean;
  /** Log every event to the console (development). */
  log: boolean;
}

interface TrackItem {
  kind: "track";
  event: string;
  properties: Props & { time: number; $insert_id: string; distinct_id?: string };
}
interface EngageItem {
  kind: "engage";
  op: "$set" | "$set_once";
  values: Props;
  distinct_id?: string;
}
type Item = TrackItem | EngageItem;

interface Identity {
  id: string;
  /** Epoch ms of the first launch with analytics (or the oldest week on the phone, for people who had the app before). */
  firstOpenAt: number;
  /** Weeks planned on this phone (own counter: history only keeps 8). */
  weeksPlanned: number;
  /** Epoch ms of the last cart that reached a store. */
  lastCartSentAt?: number;
  /** The plan whose cart last reached a store («Cart Sent To Store».first_for_plan). */
  lastCartPlanId?: string;
  /** A new person (first launch, or after «Borrar mis datos»): the next App Opened says is_first_open. */
  firstOpenPending?: boolean;
}

/** What the app already knows about the phone, to seed the identity of someone who had the app before analytics. */
export interface IdentitySeed {
  /** A profile, a plan or past weeks exist: not a first open. */
  usedBefore: boolean;
  /** Epoch ms of the oldest week on the phone. */
  oldestWeekAt?: number;
  /** Weeks already on the phone (plan + history). */
  weeks: number;
}

export const QUEUE_MAX = 1000;
export const BATCH_MAX = 50;
export const FLUSH_AT = 20;
export const FLUSH_MS = 15_000;
const PERSIST_MS = 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const BACKOFF_BASE_MS = 2000;
const BACKOFF_MAX_MS = 60_000;
const DAY_MS = 86_400_000;
/** Back from the background after this long counts as a new visit (App Opened). */
export const SESSION_GAP_MS = 30 * 60_000;
/** /track rejects a batch with events older than 5 days: older ones are dropped before sending. */
export const MAX_EVENT_AGE_MS = 4.5 * DAY_MS;

const ID_KEY = STORAGE_KEYS.analytics;
const QUEUE_KEY = STORAGE_KEYS.analyticsQueue;
const OPT_OUT_KEY = SURVIVES_WIPE.analyticsOptOut;

/**
 * The update channels whose installs send events. The same bundle (and token) is tested on
 * "preview" (TestFlight) and then promoted to "production", so the token can't tell them apart:
 * the channel does, and only real installs count. Testers' phones would otherwise mix their
 * numbers into the funnels.
 */
export const SENDING_CHANNELS: readonly string[] = ["production"];

/** Whether this install may send: a token, not a development bundle, and a channel that counts. */
export function canSend(o: { token: string | null; dev: boolean; channel: string | null }): boolean {
  return !!o.token && !o.dev && o.channel !== null && SENDING_CHANNELS.includes(o.channel);
}

/** The expo-updates channel baked into the binary; null in development and in builds without updates. */
function updateChannel(): string | null {
  try {
    return Updates.channel || null;
  } catch {
    return null;
  }
}

/** From the bundle's environment (.env, or the EAS environment of the build/update) and the binary's channel. */
export function configFromEnv(): AnalyticsConfig {
  // Written out in full: Metro only inlines `process.env.EXPO_PUBLIC_*` it can see literally.
  const token = process.env.EXPO_PUBLIC_MIXPANEL_TOKEN?.trim() || null;
  const host = process.env.EXPO_PUBLIC_MIXPANEL_API_HOST?.trim() || "https://api.mixpanel.com";
  const test = process.env.NODE_ENV === "test";
  return { token, apiHost: host.replace(/\/+$/, ""), send: canSend({ token, dev: __DEV__, channel: updateChannel() }), log: __DEV__ && !test };
}

// ---------------------------------------------------------------------------
// State

let config: AnalyticsConfig = configFromEnv();
let superProps: () => Props = () => ({});
let identity: Identity | null = null;
let queue: Item[] = [];
let ready = false;
let initing: Promise<{ isFirstOpen: boolean }> | null = null;
let inFlight: Promise<void> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;
let backgroundAt: number | null = null;
/** True until the saved choice is read: events wait in memory meanwhile. */
const enabledStore = createStore(true);

// ---------------------------------------------------------------------------
// Helpers

function warn(what: string, e?: unknown) {
  if (config.log) console.warn(`[analytics] ${what}`, e instanceof Error ? e.message : (e ?? ""));
}

/** A random id (UUID v4 shape, 36 chars): `crypto.getRandomValues` when there is one, Math.random otherwise. */
export function randomId(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function newIdentity(seed: IdentitySeed | null, now: number): Identity {
  return { id: randomId(), firstOpenAt: seed?.oldestWeekAt && seed.oldestWeekAt < now ? seed.oldestWeekAt : now, weeksPlanned: seed?.weeks ?? 0 };
}

function parseIdentity(raw: string | null): Identity | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Identity>;
    if (typeof v.id !== "string" || !v.id || typeof v.firstOpenAt !== "number") return null;
    return {
      id: v.id,
      firstOpenAt: v.firstOpenAt,
      weeksPlanned: typeof v.weeksPlanned === "number" ? v.weeksPlanned : 0,
      ...(typeof v.lastCartSentAt === "number" ? { lastCartSentAt: v.lastCartSentAt } : {}),
      ...(typeof v.lastCartPlanId === "string" ? { lastCartPlanId: v.lastCartPlanId } : {}),
      ...(v.firstOpenPending === true ? { firstOpenPending: true } : {}),
    };
  } catch {
    return null;
  }
}

function parseQueue(raw: string | null): Item[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v.filter((x) => x && (x.kind === "track" || x.kind === "engage")) as Item[]) : [];
  } catch {
    return [];
  }
}

/** Client-owned super properties (they need the identity). */
function identityProps(id: Identity, now: number): Props {
  return { days_since_first_open: Math.max(0, Math.floor((now - id.firstOpenAt) / DAY_MS)), weeks_planned: id.weeksPlanned };
}

/** Fill what an event tracked before init could not know yet. */
function stamp(item: Item) {
  if (!identity) return;
  if (item.kind === "engage") {
    item.distinct_id ??= identity.id;
    return;
  }
  if (item.properties.distinct_id) return;
  item.properties = { ...identityProps(identity, item.properties.time), ...item.properties, distinct_id: identity.id };
}

function enqueue(item: Item) {
  stamp(item);
  queue.push(item);
  if (queue.length > QUEUE_MAX) queue.splice(0, queue.length - QUEUE_MAX);
  if (!ready) return;
  schedulePersist();
  if (queue.length >= FLUSH_AT) void flushAnalytics();
  else scheduleFlush(FLUSH_MS);
}

function scheduleFlush(ms: number) {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushAnalytics();
  }, ms);
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistQueue();
  }, PERSIST_MS);
}

async function persistQueue() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    if (queue.length) await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    else await AsyncStorage.removeItem(QUEUE_KEY);
  } catch (e) {
    warn("no pudimos guardar la cola", e);
  }
}

/** Only an identity that will be used is saved: without a token (or in development) it lives in memory. */
async function persistIdentity() {
  if (!identity || !config.send) return;
  try {
    await AsyncStorage.setItem(ID_KEY, JSON.stringify(identity));
  } catch (e) {
    warn("no pudimos guardar el id", e);
  }
}

const sending = () => config.send && ready && enabledStore.get() && !!identity;

// ---------------------------------------------------------------------------
// Transport

type Outcome = "ok" | "retry" | "drop";

async function post(path: "/track" | "/engage", body: unknown[]): Promise<Outcome> {
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS) : null;
  try {
    // ip=0: no geolocation from the request's IP (traction doesn't need it).
    const res = await fetch(`${config.apiHost}${path}?ip=0&verbose=1`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: ctrl?.signal,
    });
    if (res.status === 429 || res.status >= 500) return "retry";
    if (res.status >= 400) {
      warn(`${path} respondió ${res.status}`);
      return "drop";
    }
    // verbose=1: {"status":1,"error":null}; without it, "1" or "0". Either way 0 means the batch was invalid.
    const text = await res.text().catch(() => "");
    let okFlag: unknown = text.trim();
    try {
      okFlag = (JSON.parse(text) as { status?: unknown }).status ?? okFlag;
    } catch {}
    if (okFlag === 0 || okFlag === "0") {
      warn(`${path} rechazó el lote`, text);
      return "drop";
    }
    return "ok";
  } catch (e) {
    warn(`${path} falló`, e);
    return "retry";
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The run of same-kind items at the head of the queue, up to BATCH_MAX. */
function nextBatch(): Item[] {
  const kind = queue[0]?.kind;
  const out: Item[] = [];
  for (const item of queue) {
    if (item.kind !== kind || out.length >= BATCH_MAX) break;
    out.push(item);
  }
  return out;
}

function wire(item: Item, token: string) {
  if (item.kind === "track") return { event: item.event, properties: { ...item.properties, token } };
  return { $token: token, $distinct_id: item.distinct_id ?? identity?.id ?? "", [item.op]: item.values };
}

/** Events too old for /track: one of them would get its whole batch rejected. */
function dropStale(now: number) {
  const stale = queue.filter((i) => i.kind === "track" && now - i.properties.time > MAX_EVENT_AGE_MS);
  if (!stale.length) return;
  warn(`descartamos ${stale.length} eventos de más de 4,5 días`);
  const old = new Set<Item>(stale);
  queue = queue.filter((i) => !old.has(i));
}

async function sendAll(): Promise<void> {
  while (sending() && queue.length && config.token) {
    dropStale(Date.now());
    if (!queue.length) break;
    const batch = nextBatch();
    const token = config.token;
    const outcome = await post(batch[0].kind === "track" ? "/track" : "/engage", batch.map((i) => wire(i, token)));
    if (outcome === "retry") {
      failures++;
      const wait = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (failures - 1)) + Math.floor(Math.random() * 1000);
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = null;
      scheduleFlush(wait);
      return;
    }
    failures = 0;
    // By reference: the queue may have changed while the request was out (opt-out, a reset, new events).
    const sent = new Set<Item>(batch);
    queue = queue.filter((i) => !sent.has(i));
    schedulePersist();
  }
}

// ---------------------------------------------------------------------------
// Public API

/** Where the app's super properties come from (index.ts): read at each event, so they describe that moment. */
export function setSuperPropsProvider(fn: () => Props) {
  superProps = fn;
}

/** Queue one event. Untyped on purpose: index.ts exposes the typed `track`. */
export function trackRaw(event: string, props: Props = {}) {
  try {
    const now = Date.now();
    let base: Props = {};
    try {
      base = superProps();
    } catch (e) {
      warn("super propiedades", e);
    }
    const properties: TrackItem["properties"] = {
      ...base,
      ...(identity ? identityProps(identity, now) : {}),
      ...clean(props),
      time: now,
      $insert_id: randomId(),
      ...(identity ? { distinct_id: identity.id } : {}),
    };
    if (config.log) console.log("[analytics]", event, clean(props));
    if (!config.send || (ready && !enabledStore.get())) return;
    enqueue({ kind: "track", event, properties });
  } catch (e) {
    warn("track", e);
  }
}

function clean(props: Props): Props {
  const out: Props = {};
  for (const [k, v] of Object.entries(props)) if (v !== undefined) out[k] = v;
  return out;
}

function engage(op: EngageItem["op"], values: Props) {
  try {
    const v = clean(values);
    if (!Object.keys(v).length) return;
    if (config.log) console.log("[analytics]", op, v);
    if (!config.send || (ready && !enabledStore.get())) return;
    enqueue({ kind: "engage", op, values: v });
  } catch (e) {
    warn("engage", e);
  }
}

export function setUserProps(values: UserProps) {
  engage("$set", values as Props);
}

export function setUserPropsOnce(values: UserPropsOnce) {
  engage("$set_once", values as Props);
}

/**
 * Load the id, the saved queue and the opt-out choice (boot, once the app state is in), then start
 * sending. `seed` describes the phone for someone who had the app before analytics existed.
 * Resolves `isFirstOpen` (a brand-new id on a phone with nothing on it). Safe to call many times.
 */
export function initAnalytics(seed?: () => IdentitySeed): Promise<{ isFirstOpen: boolean }> {
  initing ??= (async () => {
    let isFirstOpen = false;
    try {
      const [[, idRaw], [, queueRaw], [, optRaw]] = await AsyncStorage.multiGet([ID_KEY, QUEUE_KEY, OPT_OUT_KEY]);
      enabledStore.set(optRaw !== "1");
      const now = Date.now();
      // Nothing can be sent (no token, development): a throwaway id in memory, for the console log. The
      // real one is made (and seeded) by the first launch that can send, so its first open is that one.
      identity = config.send ? parseIdentity(idRaw) : newIdentity(null, now);
      if (!identity) {
        let s: IdentitySeed | null = null;
        try {
          s = seed?.() ?? null;
        } catch {}
        identity = { ...newIdentity(s, now), ...(s?.usedBefore ? {} : { firstOpenPending: true }) };
        await persistIdentity();
        setUserPropsOnce({ first_seen: new Date(identity.firstOpenAt).toISOString() });
      }
      isFirstOpen = !!identity.firstOpenPending;
      const pending = queue;
      queue = enabledStore.get() && config.send ? [...parseQueue(queueRaw), ...pending].slice(-QUEUE_MAX) : [];
      queue.forEach(stamp);
    } catch (e) {
      warn("init", e);
      identity ??= newIdentity(null, Date.now());
    }
    ready = true;
    if (queue.length) {
      schedulePersist();
      scheduleFlush(queue.length >= FLUSH_AT ? 0 : FLUSH_MS);
    } else if (config.send && enabledStore.get()) void persistQueue();
    return { isFirstOpen };
  })();
  return initing;
}

/** Send what's queued now. With `timeoutMs`, resolves after that at the latest (the send goes on). */
/**
 * Write the queue to storage now instead of in a second (PERSIST_MS): an urgent event tracked as the
 * app leaves (to the store's site) must be on disk if iOS kills the app before it could be sent.
 */
export function persistAnalyticsNow(): Promise<void> {
  return ready ? persistQueue() : Promise.resolve();
}

export function flushAnalytics(timeoutMs?: number): Promise<void> {
  try {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    inFlight ??= sendAll()
      .catch((e: unknown) => warn("flush", e))
      .finally(() => {
        inFlight = null;
        if (sending() && queue.length && !flushTimer) scheduleFlush(FLUSH_MS);
      });
    const run = inFlight;
    if (timeoutMs === undefined) return run;
    return Promise.race([run, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
  } catch (e) {
    warn("flush", e);
    return Promise.resolve();
  }
}

/**
 * The app went to the background or came back. Going away sends what's queued and saves the queue
 * (iOS stops timers there). Returns true when coming back after SESSION_GAP_MS or more: a new
 * visit, which boot tracks as App Opened.
 */
export function analyticsAppStateChanged(state: string, now = Date.now()): boolean {
  if (state === "background") {
    backgroundAt = now;
    if (ready) {
      void persistQueue();
      void flushAnalytics();
    }
    return false;
  }
  // Back in front: what waited (a cart sent as the app left for the store) goes out now.
  if (state === "active" && ready) void flushAnalytics();
  if (state !== "active" || backgroundAt === null) return false;
  const away = now - backgroundAt;
  backgroundAt = null;
  return away >= SESSION_GAP_MS;
}

/** Vos › «Compartir datos de uso». Off drops the queue and sends nothing until it's on again. */
export function setAnalyticsEnabled(on: boolean) {
  enabledStore.set(on);
  if (!on) {
    queue = [];
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
  }
  void (async () => {
    try {
      // Under a key «Borrar mis datos» keeps (storage.ts › SURVIVES_WIPE).
      if (on) await AsyncStorage.removeItem(OPT_OUT_KEY);
      else await AsyncStorage.setItem(OPT_OUT_KEY, "1");
      if (!on) await persistQueue();
    } catch (e) {
      warn("no pudimos guardar la preferencia", e);
    }
  })();
}

export function isAnalyticsEnabled() {
  return enabledStore.get();
}

export function useAnalyticsEnabled() {
  return useStore(enabledStore);
}

/** Events can actually leave: a token, not development, and the Vos switch on. */
export function isAnalyticsSending() {
  return config.send && enabledStore.get();
}

/** isAnalyticsSending for React. */
export function useAnalyticsSending() {
  return useStore(enabledStore) && config.send;
}

/**
 * The saved Vos › «Compartir datos de uso» choice, read straight from storage without starting
 * analytics (for Sentry, which must know it before its own init). True unless turned off.
 */
export async function readAnalyticsEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(OPT_OUT_KEY)) !== "1";
  } catch {
    return true;
  }
}

/** The anonymous id, for Vos' build line (to put a tester's phone in an «internal» cohort). Null before init. */
export function analyticsId(): string | null {
  return identity?.id ?? null;
}

/** Whether this App Opened is a new person's first (once: the flag is spent). */
export function takeFirstOpen(): boolean {
  if (!identity?.firstOpenPending) return false;
  const { firstOpenPending: _, ...rest } = identity;
  identity = rest;
  void persistIdentity();
  return true;
}

/**
 * «Borrar mis datos», after the keys are gone: a new anonymous id and first-open date, as on a new
 * phone. Events already queued keep the old id (a Data Wiped that couldn't leave yet still counts
 * for the person who wiped). The opt-out choice stays.
 */
export async function resetAnalyticsIdentity(): Promise<void> {
  try {
    identity = { ...newIdentity(null, Date.now()), firstOpenPending: true };
    queue = queue.filter((i) => i.kind === "track");
    // Only written back when it will be used: otherwise the next launch makes a new one anyway, and the
    // wipe leaves storage as clean as a new install.
    if (config.send && enabledStore.get()) {
      await persistIdentity();
      setUserPropsOnce({ first_seen: new Date(identity.firstOpenAt).toISOString() });
      await persistQueue();
    }
  } catch (e) {
    warn("reset", e);
  }
}

/** One more week planned on this phone: returns the new count (0 before init). */
export function countWeekPlanned(): number {
  if (!identity) return 0;
  identity = { ...identity, weeksPlanned: identity.weeksPlanned + 1 };
  void persistIdentity();
  setUserProps({ weeks_planned: identity.weeksPlanned });
  return identity.weeksPlanned;
}

/** A cart reached the store now, for the plan `planId`. */
export function noteCartSent(planId?: string, now = Date.now()) {
  if (!identity) return;
  identity = { ...identity, lastCartSentAt: now, ...(planId ? { lastCartPlanId: planId } : {}) };
  void persistIdentity();
  setUserProps({ last_cart_sent_at: new Date(now).toISOString() });
}

/** What the PMF survey needs to know about this phone (null before init). */
export function analyticsFacts(): { firstOpenAt: number; weeksPlanned: number; lastCartSentAt: number | null; lastCartPlanId: string | null } | null {
  return identity
    ? { firstOpenAt: identity.firstOpenAt, weeksPlanned: identity.weeksPlanned, lastCartSentAt: identity.lastCartSentAt ?? null, lastCartPlanId: identity.lastCartPlanId ?? null }
    : null;
}

// ---------------------------------------------------------------------------
// Tests

/** Test helper: a fresh client with this config. */
export function resetAnalyticsForTests(next: Partial<AnalyticsConfig> = {}) {
  if (flushTimer) clearTimeout(flushTimer);
  if (persistTimer) clearTimeout(persistTimer);
  flushTimer = persistTimer = null;
  config = { ...configFromEnv(), ...next };
  identity = null;
  queue = [];
  ready = false;
  initing = null;
  inFlight = null;
  failures = 0;
  backgroundAt = null;
  superProps = () => ({});
  enabledStore.set(true);
}

/** Test helper: what's waiting to be sent. */
export function queuedForTests(): readonly Item[] {
  return queue;
}
