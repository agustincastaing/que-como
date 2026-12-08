// Local meal reminders (expo-notifications, no push server). Off by default:
// the person turns them on from Vos › Recordatorios, or from the one-time offer
// after the cart reached the store or at the end of Semana (reminder-offer.ts);
// permission is only ever asked from one of those taps. While on, every change to the plan reschedules:
// "Hoy: <plato>" at 18:00 for each upcoming dinner (10:30 for lunches), a
// "sacá la carne del freezer" nudge at 10:00 when dinner needs it (at most two
// per day), and "Planeá la que viene" the evening before the plan's last day
// (weeks.ts). Tapping one opens the recipe or the week, where planning the
// next one is offered. Promo reminders join the same schedule (`setExtraReminders`):
// the evening before the best shopping day, and one the person asks for from
// the "te arriesgás" sheet. Everything is a no-op on web.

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
import { planDate } from "./derive";
import { persist, STORAGE_KEYS } from "./storage";
import { createStore, useStore } from "./store";
import { hash36 } from "./text";
import type { Plan, PlannedMeal, Protein } from "./types";
import { planNextReminder, tailOf } from "./weeks";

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
    const soon = Date.now() + 60_000;
    const asked = keepAsked ? (extras.get("promo-pedido") ?? []).filter((r) => r.date.getTime() > soon) : [];
    for (const spec of asked) await scheduleAsked(spec);
  });
}

/** The one-off reminder on its own, outside the meal schedule. */
async function scheduleAsked(spec: ReminderSpec) {
  await ensureChannel();
  await Notifications.cancelScheduledNotificationAsync("promo-pedido").catch(warnInDev("no pudimos cancelar el aviso de la promo"));
  await Notifications.scheduleNotificationAsync({
    identifier: "promo-pedido",
    content: { title: spec.title, body: spec.body, data: { url: spec.url }, sound: true },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: spec.date, ...channel },
  }).catch(warnInDev("no pudimos programar el aviso de la promo"));
}

// ---------------------------------------------------------------------------
// What to schedule (pure)

export interface ReminderSpec {
  date: Date;
  title: string;
  body: string;
  url: string;
}

/** What thaws, said plainly ("el pollo", "la carne"), and its "pasalo/pasala". */
const FROZEN: Partial<Record<Protein, [string, string]>> = {
  vacuna: ["la carne", "pasala"],
  cerdo: ["la carne", "pasala"],
  pollo: ["el pollo", "pasalo"],
  pescado: ["el pescado", "pasalo"],
  mariscos: ["los mariscos", "pasalos"],
};

const at = (plan: Plan, day: number, hour: number, minute = 0) => {
  const d = planDate(plan, day);
  d.setHours(hour, minute, 0, 0);
  return d;
};

const recipeUrl = (m: PlannedMeal) => `/receta/${m.recipeId}?dia=${m.day}&comida=${m.meal}`;

/** The week screen offers "Planear la que viene" at the top in the plan's last days. */
const PLAN_NEXT_URL = "/semana";
const PLAN_NEXT_TITLE = "Planeá la semana que viene";
const PLAN_NEXT_BODY = "Mañana termina esta. En dos minutos tenés las comidas y la lista del súper.";

/**
 * Everything to schedule: the plan's meals, the days left of the previous
 * week while this one waits to start (`tail`), and one "planeá la que viene"
 * relative to the plan's end.
 */
export function allRemindersFor(plan: Plan, tail: Plan | null, now = new Date()): ReminderSpec[] {
  const out = [...(tail ? remindersFor(tail, now, false) : []), ...remindersFor(plan, now)];
  const next = planNextReminder(plan, now);
  if (next) {
    const body = next.ended ? "Ya terminó la semana. En dos minutos tenés la próxima y la lista del súper." : PLAN_NEXT_BODY;
    out.push({ date: next.date, title: PLAN_NEXT_TITLE, body, url: PLAN_NEXT_URL });
  }
  return out;
}

/**
 * Reminders for the plan's upcoming days (only future times). At most two per
 * day. `linked` false for a week that's no longer the plan: its recipes open
 * without the slot.
 */
function remindersFor(plan: Plan, now = new Date(), linked = true): ReminderSpec[] {
  const url = (m: PlannedMeal) => (linked ? recipeUrl(m) : `/receta/${m.recipeId}`);
  const out: ReminderSpec[] = [];
  const days = [...new Set(plan.meals.map((m) => m.day))].sort((a, b) => a - b);
  for (const day of days) {
    const cooked = (meal: PlannedMeal["meal"]) => plan.meals.find((m) => m.day === day && m.meal === meal && !m.fromLeftovers);
    const dinner = cooked("cena");
    const lunch = cooked("almuerzo");
    const dinnerRecipe = dinner && recipesById.get(dinner.recipeId);
    const lunchRecipe = lunch && recipesById.get(lunch.recipeId);
    const thaw = dinnerRecipe ? FROZEN[dinnerRecipe.protein] : undefined;

    if (lunch && lunchRecipe) {
      out.push({
        date: at(plan, day, 10, 30),
        title: `Hoy al mediodía: ${lunchRecipe.name}`,
        body: thaw ? `Y para la noche, sacá ${thaw[0]} del freezer.` : `Lleva ${formatMinutes(lunchRecipe.timeMinutes)}. Tocá para ver la receta.`,
        url: url(lunch),
      });
    } else if (dinner && thaw && dinnerRecipe) {
      out.push({
        date: at(plan, day, 10),
        title: `Para la cena: ${dinnerRecipe.name}`,
        body: `Si ${thaw[0]} ${thaw[0] === "los mariscos" ? "están" : "está"} en el freezer, ${thaw[1]} ahora a la heladera.`,
        url: url(dinner),
      });
    }

    if (dinner && dinnerRecipe) {
      const feedsTomorrow = plan.meals.some((m) => m.day === day + 1 && m.meal === "almuerzo" && m.fromLeftovers);
      out.push({
        date: at(plan, day, 18),
        title: `Hoy: ${dinnerRecipe.name}`,
        body: feedsTomorrow
          ? "Hacé el doble: mañana almorzás las sobras."
          : `Lleva ${formatMinutes(dinnerRecipe.timeMinutes)}. Tocá para ver la receta.`,
        url: url(dinner),
      });
    }
  }
  return out.filter((r) => r.date.getTime() > now.getTime() + 60_000);
}

// ---------------------------------------------------------------------------
// Extra reminders from other features (promos), by source. Rescheduling cancels
// everything, so they live here and go out with the meals.

const extras = new Map<string, ReminderSpec[]>();
/** Bumped on every change of `extras`: what the scheduling hook watches. */
const extrasVersion = createStore(0);

const specKey = (specs: ReminderSpec[]) => JSON.stringify(specs.map((r) => [r.date.getTime(), r.title, r.body, r.url]));

/** Replace the reminders of `source` ("promo-dia", "promo-pedido"). Only future ones are scheduled. */
export function setExtraReminders(source: string, specs: ReminderSpec[]) {
  if (specKey(extras.get(source) ?? []) === specKey(specs)) return;
  if (specs.length) extras.set(source, specs);
  else extras.delete(source);
  extrasVersion.set((v) => v + 1);
}

function extraReminders(now = new Date()): ReminderSpec[] {
  return [...extras.values()].flat().filter((r) => r.date.getTime() > now.getTime() + 60_000);
}

const useExtrasVersion = () => useStore(extrasVersion, 0);

/**
 * A one-off reminder the person asked for ("Recordámelo el lunes a la noche").
 * Asks for permission if needed, without turning on the meal reminders. With
 * those on, it joins their schedule; otherwise it goes out on its own.
 */
export async function scheduleOneOff(spec: ReminderSpec): Promise<ReminderPermission> {
  if (!isNative) return "denied";
  const perm = await ensureReminderPermission();
  if (perm !== "granted") return perm;
  setExtraReminders("promo-pedido", [spec]);
  if (!pref.get()) await enqueue(() => scheduleAsked(spec));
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
    description: "Qué toca cocinar cada día y cuándo planear la semana que viene.",
    importance: Notifications.AndroidImportance.DEFAULT,
  })
    .then(() => {})
    .catch(warnInDev("no pudimos crear el canal de avisos"));
  return channelReady;
}

const channel = Platform.OS === "android" ? { channelId: CHANNEL } : {};

/** A reminder's identifier is what it says and when, so one already scheduled is recognised and left alone. */
export function reminderId(r: ReminderSpec): string {
  return `qc-${hash36(`${r.date.getTime()}|${r.title}|${r.body}|${r.url}`)}-${r.date.getTime().toString(36)}`;
}

/**
 * Make what's scheduled match the reminders due: cancel the ones no longer wanted, schedule the
 * missing ones. A launch with nothing new is one native call instead of a cancel-all plus ~20
 * schedules. Exported for tests.
 */
export async function reschedule(plan: Plan | null, tail: Plan | null) {
  await ensureChannel();
  const wanted = new Map([...(plan ? allRemindersFor(plan, tail) : []), ...extraReminders()].map((r) => [reminderId(r), r]));
  const scheduled = await Notifications.getAllScheduledNotificationsAsync().catch((e: unknown) => {
    warnInDev("no pudimos leer los avisos programados")(e);
    return null;
  });
  // Can't tell what's there: start over, as before.
  if (!scheduled) await Notifications.cancelAllScheduledNotificationsAsync().catch(warnInDev("no pudimos cancelar los avisos"));
  const have = new Set(scheduled?.map((n) => n.identifier));
  for (const n of scheduled ?? []) if (!wanted.has(n.identifier)) await Notifications.cancelScheduledNotificationAsync(n.identifier).catch(warnInDev("no pudimos cancelar un aviso"));
  for (const [identifier, r] of wanted) {
    if (have.has(identifier)) continue;
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: { title: r.title, body: r.body, data: { url: r.url }, sound: true },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.date, ...channel },
    }).catch(warnInDev("no pudimos programar un aviso"));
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
      title: r ? `Hoy: ${r.name}` : PLAN_NEXT_TITLE,
      body: r ? `Lleva ${formatMinutes(r.timeMinutes)}. Tocá para ver la receta.` : PLAN_NEXT_BODY,
      data: { url: first ? recipeUrl(first) : PLAN_NEXT_URL },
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

/** What kind of reminder was tapped, for analytics: from where it leads (and the promo one by its fixed identifier). */
export function notificationKind(identifier: string, url: string): string {
  if (identifier === "promo-pedido") return "promo-pedido";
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
  const extrasVer = useExtrasVersion();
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
      track("Notification Opened", { kind: notificationKind(response.notification.request.identifier, url) });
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

  // Reschedule when the plan (a new object on every change), the extra reminders or the switch change.
  const hydrated = app !== null;
  useEffect(() => {
    if (!isNative || !hydrated || !on) return;
    const t = setTimeout(() => {
      enqueue(() => reschedule(plan, tail));
    }, 400);
    return () => clearTimeout(t);
  }, [on, plan, tail, hydrated, extrasVer]);
}
