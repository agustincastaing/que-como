// The reminders, offered once outside Vos (lib/reminder-offer.ts): the pitch,
// its two answers, and the card inside Semana.

import { BadgePercent, Bell, CalendarDays, CookingPot, Snowflake } from "@/components/ui/icons";
import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Button, T } from "@/components/ui";
import { afterSheet } from "@/features/plan/actions";
import { setUserProps, track } from "@/lib/analytics";
import { type AppState, useAppState } from "@/lib/app-state";
import { firstShown, type OfferSurface, type PitchKind, pitchLine, pitchRows, useReminderOffer, useSeenWeek } from "@/lib/reminder-offer";
import { shortStoreName, storeMeta } from "@/lib/store-meta";
import { showToast } from "@/lib/ui-store";
import { makeStyles, radius, softLayout, useColors } from "@/theme";

export const OFFER_TITLE = "¿Te avisamos durante la semana?";
/** The store whose promos can be announced: none without the payment methods. */
const promosAt = (app: AppState | null) => (app?.wallet?.status === "completo" ? shortStoreName(storeMeta(app.store).name) : null);

/** Said wherever they are turned on (the offer and Vos). */
export const REMINDERS_ON = "Listo. Te avisamos como mucho una vez por día.";

/** What they get, concretely (the same reminders as Vos › «Avisos de la semana»). */
export function ReminderPitch() {
  const s = useStyles();
  const c = useColors();
  const app = useAppState();
  return (
    <View style={s.gap12}>
      {pitchRows(app?.plan?.meals ?? [], promosAt(app)).map(({ kind, text }) => {
        const Icon = PITCH_ICON[kind];
        return (
          <View key={kind} style={s.pitchRow}>
            <Icon size={20} color={c.inkMuted} />
            <T style={s.fill}>{text}</T>
          </View>
        );
      })}
      <T v="bodySm" tone="muted">
        Como mucho un aviso por día. Los apagás en Vos.
      </T>
    </View>
  );
}
const PITCH_ICON: Record<PitchKind, typeof CookingPot> = { buy: BadgePercent, freezer: Snowflake, cook: CookingPot, plan: CalendarDays };

/** The offer's answers, with what each one says back. `onDone` runs after either. `surface`: where it was offered (analytics). */
export function useOfferAnswers(onDone: () => void, active: boolean, surface: OfferSurface) {
  const offer = useReminderOffer(active);
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    if (busy) return;
    setBusy(true);
    let message = "No pudimos activar los avisos. Probá desde Vos.";
    try {
      const res = await offer.accept();
      track("Reminders Offer Answered", { accepted: true, permission: res, surface });
      setUserProps({ reminders_enabled: res === "granted" });
      message = res === "granted" ? REMINDERS_ON : "Sin permiso no podemos avisarte. Si cambiás de idea, activalos desde Vos.";
    } catch {
      // The message above.
    }
    setBusy(false);
    onDone();
    // A toast entering while a sheet slides out can crash Reanimated.
    afterSheet(() => showToast(message));
  };
  const dismiss = () => {
    track("Reminders Offer Answered", { accepted: false, surface });
    offer.dismiss();
    onDone();
  };
  return { offer: offer.offer, busy, accept, dismiss };
}

/** «Activar avisos» / «Ahora no», for a sheet's footer. */
export function OfferButtons({ busy, onAccept, onDismiss }: { busy: boolean; onAccept: () => void; onDismiss: () => void }) {
  const s = useStyles();
  const c = useColors();
  return (
    <View style={s.gap8}>
      <Button label="Activar avisos" icon={<Bell size={18} color={c.onCobalt} />} loading={busy} onPress={onAccept} accessibilityHint="Te pide permiso para mandarte notificaciones." />
      <Button variant="link" label="Ahora no" disabled={busy} onPress={onDismiss} style={s.center} />
    </View>
  );
}

/** «Reminders Offer Shown», once per session and surface, when `visible` really is on screen. */
export function useOfferShown(visible: boolean, surface: OfferSurface) {
  useEffect(() => {
    if (visible && firstShown(surface)) track("Reminders Offer Shown", { surface });
  }, [visible, surface]);
}

/**
 * The offer inside Semana (`visible`: the week can show it). It sits after the first day, or on top once
 * the person has seen their cart or a recipe. The place only changes while Semana is out of focus, so
 * nothing jumps under a finger.
 */
export function useRemindersCard(visible: boolean) {
  const focused = useIsFocused();
  const seen = useSeenWeek();
  const [top, setTop] = useState(seen);
  if (!focused && top !== seen) setTop(seen);
  const surface = top ? "semana_top" : "semana_list";
  const answers = useOfferAnswers(softLayout, true, surface);
  useOfferShown(visible && focused && answers.offer, surface);
  // Answering hides the offer at once: the card stays while the OS asks.
  const card = visible && (answers.offer || answers.busy) ? <RemindersCard top={top} busy={answers.busy} onAccept={answers.accept} onDismiss={answers.dismiss} /> : null;
  return { top, card };
}

/** Not a modal: the pitch in one sentence and its two answers. Quiet buttons: the dish is what the screen is about. */
export function RemindersCard({ top, busy, onAccept, onDismiss }: { top: boolean; busy: boolean; onAccept: () => void; onDismiss: () => void }) {
  const s = useStyles();
  const c = useColors();
  const app = useAppState();
  return (
    <View style={[s.card, top && s.cardTop]}>
      <T v="title" accessibilityRole="header">
        {OFFER_TITLE}
      </T>
      <T v="bodySm" tone="muted" style={s.body}>
        {pitchLine(app?.plan?.meals ?? [], promosAt(app))}
      </T>
      <View style={s.answers}>
        <Button variant="secondary" haptic label="Activar avisos" icon={<Bell size={18} color={c.ink} />} loading={busy} onPress={onAccept} accessibilityHint="Te pide permiso para mandarte notificaciones." />
        <Button variant="quiet" label="Ahora no" disabled={busy} onPress={onDismiss} />
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  gap12: { gap: 12, marginTop: 4 },
  pitchRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  fill: { flex: 1 },
  gap8: { gap: 8 },
  center: { alignSelf: "center" },
  // In the list the day above leaves its own space, and the next one brings 22.
  card: { marginTop: 8, padding: 16, borderRadius: radius.lg, borderWidth: 1, borderColor: c.line },
  cardTop: { marginTop: 24 },
  body: { marginTop: 4, marginBottom: 12 },
  answers: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
}));
