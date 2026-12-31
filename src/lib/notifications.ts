// Local reminders (expo-notifications, no push server). Off by default: the person turns them on from
// Vos › «Avisos de la semana», from the card in Semana or after the cart reached the store
// (reminder-offer.ts); permission is only ever asked from one of those taps. What goes out and when is
// reminder-schedule.ts: one a day at most, a few a week. While on, every change to the plan, the shopping
// or the best day chooses again. The one the person asks for from the "te arriesgás" sheet goes out even
// with the rest off. Everything is a no-op on web.

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { track } from "./analytics";
import { formatMinutes } from "./format";
import { useAppState } from "./app-state";
import { recipesById } from "./catalog";
import { warnInDev } from "./log";
import { type BuyDay, chooseReminders, type LogEntry, nextLog, parseLog, type ReminderSpec, type ScheduleInput } from "./reminder-schedule";
import { persist, STORAGE_KEYS } from "./storage";
import { createStore, useStore } from "./store";
import { hash36 } from "./text";
import type { Plan } from "./types";
import { tailOf } from "./weeks";

const KEY = STORAGE_KEYS.reminders;
const CHANNEL = "recordatorios";
const isNative = Platform.OS !== "web";

// ---------------------------------------------------------------------------
// The on/off preference (persisted), as a tiny external store.

const pref = createStore<boolean | null>(null); // null until loaded
let loading: Promise<void> | null = null;

function loadPref(): Promise<void> {
  loading ??= AsyncStorage.getItem(KEY)
    .then((v) => pref.set(v === "1"))
    .catch(() => pref.set(false));
  return loading;
}

function writePref(on: boolean) {
  pref.set(on);
  persist(KEY, on ? "1" : "0");
}

/** Whether meal reminders are on. `null` while the saved preference loads. */
export function useRemindersEnabled(): boolean | null {
  return useSyncExternalStore(
    (l) => {
      const unsubscribe = pref.subscribe(l);
      if (pref.get() === null) loadPref();
      return unsubscribe;
    },
    () => (isNative ? pref.get() : false),
    () => false,
  );
}

export type ReminderPermission = "granted" | "denied" | "undetermined";

function toPermission(p: Notifications.NotificationPermissionsStatus): ReminderPermission {
  if (p.granted) return "granted";
  const ios = p.ios?.status;
  if (ios === Notifications.IosAuthorizationStatus.PROVISIONAL || ios === Notifications.IosAuthorizationStatus.EPHEMERAL) return "granted";
  return p.canAskAgain ? "undetermined" : "denied";
}

/** Current OS permission, without asking. */
export async function getReminderPermission(): Promise<ReminderPermission> {
  if (!isNative) return "denied";
  try {
    return toPermission(await Notifications.getPermissionsAsync());
  } catch {
    return "undetermined";
  }
}

/** The OS permission, asked for when it can still be (only from a tap, never at launch). */
async function ensureReminderPermission(): Promise<ReminderPermission> {
  const perm = await getReminderPermission();
  if (perm !== "undetermined") return perm;
  try {
    return toPermission(await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } }));
  } catch {
    return "denied";
  }
}

/**
 * Turn reminders on: asks for permission (only here, never at launch) and
 * schedules the week. Resolves "denied" when the OS said no; the caller
 * explains and offers Linking.openSettings().
 */
export async function enableReminders(): Promise<ReminderPermission> {
  if (!isNative) return "denied";
  const perm = await ensureReminderPermission();
  if (perm !== "granted") return perm;
  await enqueue(async () => writeLog((await readLog()) ?? []));
  writePref(true);
  return "granted";
}

/**
 * Turn reminders off and cancel what they scheduled. A reminder the person asked for on its own
 * ("Recordámelo…", scheduleOneOff) stays, unless `keepAsked` is false ("Borrar mis datos").
 */
export async function disableReminders({ keepAsked = true }: { keepAsked?: boolean } = {}) {
  if (!isNative) return;
  writePref(false);
  await enqueue(async () => {
    await Notifications.cancelAllScheduledNotificationsAsync().catch(warnInDev("no pudimos cancelar los avisos"));
    const spec = keepAsked ? asked.get() : null;
    // What already went out today still counts if they're turned back on.
    await writeLog(nextLog((await readLog()) ?? [], []));
    if (spec && spec.date.getTime() > Date.now() + 60_000) await scheduleAsked(spec);
  });
}

/** The one-off reminder on its own, with the others off. */
async function scheduleAsked(spec: ReminderSpec) {
  await ensureChannel();
  await Notifications.cancelScheduledNotificationAsync(ASKED_ID).catch(warnInDev("no pudimos cancelar el aviso de la promo"));
  await submit(ASKED_ID, spec).catch(warnInDev("no pudimos programar el aviso de la promo"));
  // Noted, so turning the rest on that day doesn't add a second one.
  await writeLog(nextLog((await readLog()) ?? [], [spec]));
}

const ASKED_ID = "promo-pedido";
const submit = (identifier: string, r: ReminderSpec) =>
  Notifications.scheduleNotificationAsync({
    identifier,
    content: { title: r.title, body: r.body, data: { url: r.url, kind: r.kind }, sound: true },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.date, ...channel },
  });

// ---------------------------------------------------------------------------
// What was scheduled (reminder-schedule.ts › the log). Read and written inside the queue only.

/** Null: turned on by a version that kept no log. */
async function readLog(): Promise<LogEntry[] | null> {
  const raw = await AsyncStorage.getItem(STORAGE_KEYS.remindersLog).catch(() => null);
  return raw === null ? null : parseLog(raw);
}

async function writeLog(log: LogEntry[]) {
  await AsyncStorage.setItem(STORAGE_KEYS.remindersLog, JSON.stringify(log)).catch(warnInDev("no pudimos guardar los avisos programados"));
}

// ---------------------------------------------------------------------------
// What the promos bring (PromoReminderSync): the reminder asked for, and the best day to shop.

const asked = createStore<ReminderSpec | null>(null);

/**
 * The best day, or why there's none yet. `pending`: the cart isn't priced (a cold start, no signal), so the
 * one scheduled last time stays as long as `holds` says nothing it was worked out for changed.
 */
export type BuyState = { status: "ready"; buy: BuyDay | null } | { status: "pending"; key: string; holds: (b: BuyDay) => boolean };
const buying = createStore<BuyState | null>(null);

const buyKey = (b: BuyState | null) => (b?.status === "pending" ? `pending|${b.key}` : JSON.stringify(b));

export function setBuyDay(next: BuyState) {
  if (buyKey(buying.get()) !== buyKey(next)) buying.set(next);
}

/** The reminder asked for («Recordámelo…»), as saved. */
export function setAskedReminder(spec: { date: Date; title: string; body: string; url: string } | null) {
  const next: ReminderSpec | null = spec ? { ...spec, kind: "pedido", week: "" } : null;
  if (JSON.stringify(asked.get()) !== JSON.stringify(next)) asked.set(next);
}

/** «Borrar mis datos». */
export function resetReminderSources() {
  asked.set(null);
  buying.set(null);
}

/**
 * A one-off reminder the person asked for ("Recordámelo el lunes a la noche").
 * Asks for permission if needed, without turning on the others. With those on,
 * it joins their schedule; otherwise it goes out on its own.
 */
export async function scheduleOneOff(spec: { date: Date; title: string; body: string; url: string }): Promise<ReminderPermission> {
  if (!isNative) return "denied";
  const perm = await ensureReminderPermission();
  if (perm !== "granted") return perm;
  setAskedReminder(spec);
  if (!pref.get()) await enqueue(() => scheduleAsked({ ...spec, kind: "pedido", week: "" }));
  return "granted";
}

// ---------------------------------------------------------------------------
// Scheduling (serialised: cancel-all and schedule never interleave)

let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
}

let channelReady: Promise<void> | null = null;
function ensureChannel() {
  if (Platform.OS !== "android") return Promise.resolve();
  channelReady ??= Notifications.setNotificationChannelAsync(CHANNEL, {
    name: "Recordatorios",
    description: "Compras y descuentos, qué sacar del freezer, qué cocinar y cuándo armar la semana que viene.",
    importance: Notifications.AndroidImportance.DEFAULT,
  })
    .then(() => {})
    .catch(warnInDev("no pudimos crear el canal de avisos"));
  return channelReady;
}

const channel = Platform.OS === "android" ? { channelId: CHANNEL } : {};

/** A reminder's identifier is what it says and when, so one already scheduled is recognised and left alone. */
export function reminderId(r: Pick<ReminderSpec, "date" | "title" | "body" | "url">): string {
  return `qc-${hash36(`${r.date.getTime()}|${r.title}|${r.body}|${r.url}`)}-${r.date.getTime().toString(36)}`;
}

/** The best day to schedule: the one just worked out or, while the cart isn't priced, the one from last time if it still holds. */
function currentBuy(state: BuyState | null, log: readonly LogEntry[], plan: Plan | null): BuyDay | null {
  if (state?.status === "ready") return state.buy;
  const last = log.find((e) => e.kind === "comprar" && e.at > Date.now() && e.week === plan?.startDate)?.buy;
  return last && (!state || state.holds(last)) ? last : null;
}

/**
 * Make what's scheduled match the reminders due: cancel the ones no longer wanted, schedule the
 * missing ones. A launch with nothing new is one native call instead of a cancel-all plus a handful of
 * schedules. Exported for tests.
 */
export async function reschedule(input: Pick<ScheduleInput, "plan" | "tail" | "shopped">) {
  await ensureChannel();
  const now = new Date();
  // Without a log, an older version may have sent today's already: today counts as taken.
  const log = (await readLog()) ?? [{ kind: "pedido" as const, at: now.getTime(), week: "" }];
  const chosen = chooseReminders({ ...input, buy: currentBuy(buying.get(), log, input.plan), asked: asked.get(), log }, now);
  const wanted = new Map(chosen.map((r) => [reminderId(r), r]));
  const scheduled = await Notifications.getAllScheduledNotificationsAsync().catch((e: unknown) => {
    warnInDev("no pudimos leer los avisos programados")(e);
    return null;
  });
  // Can't tell what's there: start over, as before.
  if (!scheduled) await Notifications.cancelAllScheduledNotificationsAsync().catch(warnInDev("no pudimos cancelar los avisos"));
  const have = new Set(scheduled?.map((n) => n.identifier));
  for (const n of scheduled ?? []) if (!wanted.has(n.identifier)) await Notifications.cancelScheduledNotificationAsync(n.identifier).catch(warnInDev("no pudimos cancelar un aviso"));
  // Before scheduling: killed halfway, a day that got none beats a day that gets two.
  await writeLog(nextLog(log, chosen, now));
  for (const [identifier, r] of wanted) {
    if (have.has(identifier)) continue;
    await submit(identifier, r).catch(warnInDev("no pudimos programar un aviso"));
  }
}

/** Dev helper: a reminder in five seconds, to try the banner and the tap. */
export async function scheduleTestReminder(plan: Plan | null) {
  if (!isNative) return;
  await ensureChannel();
  const first = plan?.meals.find((m) => !m.fromLeftovers);
  const r = first && recipesById.get(first.recipeId);
  await Notifications.scheduleNotificationAsync({
    content: {
      title: r ? `Hoy: ${r.name}` : "¿Armamos la semana que viene?",
      body: r ? `Lleva ${formatMinutes(r.timeMinutes)}. Tocá para ver la receta.` : "En dos minutos tenés las comidas y la lista del súper.",
      data: { url: first ? `/receta/${first.recipeId}?dia=${first.day}&comida=${first.meal}` : "/semana" },
      sound: true,
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5, ...channel },
  });
}

// ---------------------------------------------------------------------------
// Root-layout hook

let handlerSet = false;
function setHandlerOnce() {
  if (handlerSet) return;
  handlerSet = true;
  // Show reminders while the app is open too.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

function urlOf(response: Notifications.NotificationResponse): string | null {
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return null;
  const url = response.notification.request.content.data?.url;
  return typeof url === "string" && url.startsWith("/") ? url : null;
}

/** What kind of reminder was tapped, for analytics. One scheduled by an older version has no `kind`: told from where it leads. */
export function notificationKind(identifier: string, url: string, kind?: unknown): string {
  if (identifier === ASKED_ID || kind === "pedido") return "promo-pedido";
  if (typeof kind === "string") return kind;
  if (url.startsWith("/receta/")) return "meal";
  if (url.startsWith("/semana")) return "plan-next";
  if (url.startsWith("/compras")) return "promo-dia";
  return "other";
}

function open(url: string) {
  if (url.startsWith("/receta/")) router.push(url as never);
  else router.navigate(url as never);
}

/**
 * Mount once in the root layout, passing whether the navigator is up.
 * Keeps the scheduled reminders in sync with the plan and opens the right
 * screen when a reminder is tapped (warm or cold start).
 */
export function useMealReminders(ready: boolean) {
  const on = useRemindersEnabled();
  const app = useAppState();
  const plan = app?.plan ?? null;
  const history = app?.history;
  const profile = app?.profile ?? null;
  const tail = useMemo(() => (history ? tailOf(history, plan, profile) : null), [history, plan, profile]);
  const shopped = !!plan && app?.tweaks.shoppedFor === plan.id;
  const askedNow = useStore(asked, null);
  const buyNow = useStore(buying, null);
  const pending = useRef<string | null>(null);
  const handled = useRef(new Set<string>());
  const readyRef = useRef(ready);
  useEffect(() => {
    readyRef.current = ready;
  }, [ready]);

  // Handler + tap listener + the response that cold-started the app.
  useEffect(() => {
    if (!isNative) return;
    setHandlerOnce();
    const take = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const id = response.notification.request.identifier + ":" + response.notification.date;
      if (handled.current.has(id)) return;
      handled.current.add(id);
      const url = urlOf(response);
      if (!url) return;
      track("Notification Opened", { kind: notificationKind(response.notification.request.identifier, url, response.notification.request.content.data?.kind) });
      try {
        Notifications.clearLastNotificationResponse();
      } catch {}
      if (readyRef.current) open(url);
      else pending.current = url;
    };
    try {
      take(Notifications.getLastNotificationResponse());
    } catch {}
    const sub = Notifications.addNotificationResponseReceivedListener(take);
    return () => sub.remove();
  }, []);

  // Cold start: wait for the navigator (and the welcome redirect) before opening.
  useEffect(() => {
    if (!ready || !pending.current) return;
    const url = pending.current;
    pending.current = null;
    const t = setTimeout(() => open(url), 350);
    return () => clearTimeout(t);
  }, [ready]);

  // Choose again when the plan (a new object on every change), the shopping, the promos or the switch change.
  const hydrated = app !== null;
  useEffect(() => {
    if (!isNative || !hydrated || !on) return;
    const t = setTimeout(() => {
      enqueue(() => reschedule({ plan, tail, shopped }));
    }, 400);
    return () => clearTimeout(t);
  }, [on, plan, tail, shopped, hydrated, askedNow, buyNow]);
}
