// The reminders, offered once outside Vos (lib/reminder-offer.ts): the pitch,
// its two answers, and the quiet line at the end of Semana that opens it.

import { BadgePercent, Bell, CalendarDays, CookingPot, Snowflake } from "@/components/ui/icons";
import { useState } from "react";
import { View } from "react-native";
import { Button, Sheet, T } from "@/components/ui";
import { setUserProps, track } from "@/lib/analytics";
import { useAppState } from "@/lib/app-state";
import { type PitchKind, pitchRows, useReminderOffer } from "@/lib/reminder-offer";
import { showToast } from "@/lib/ui-store";
import { makeStyles, useColors } from "@/theme";

export const OFFER_TITLE = "¿Te avisamos qué cocinar?";

/** What they get, concretely (the same reminders as Vos › «Avisos de la semana»). */
export function ReminderPitch() {
  const s = useStyles();
  const c = useColors();
  const meals = useAppState()?.plan?.meals ?? [];
  return (
    <View style={s.gap12}>
      {pitchRows(meals).map(({ kind, text }) => {
        const Icon = PITCH_ICON[kind];
        return (
          <View key={kind} style={s.pitchRow}>
            <Icon size={20} color={c.inkMuted} />
            <T style={s.fill}>{text}</T>
          </View>
        );
      })}
    </View>
  );
}
const PITCH_ICON: Record<PitchKind, typeof CookingPot> = { cook: CookingPot, freezer: Snowflake, plan: CalendarDays, promo: BadgePercent };

/** The offer's answers, with what each one says back. `onDone` runs after either. `surface`: where it was offered (analytics). */
export function useOfferAnswers(onDone: () => void, active = true, surface: "semana" | "follow_up" = "semana") {
  const offer = useReminderOffer(active);
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await offer.accept();
      track("Reminders Offer Answered", { accepted: true, permission: res, surface });
      setUserProps({ reminders_enabled: res === "granted" });
      showToast(res === "granted" ? "Listo: te avisamos qué toca cocinar." : "Sin permiso no podemos avisarte. Si cambiás de idea, activalos desde Vos.");
    } catch {
      showToast("No pudimos activar los avisos. Probá desde Vos.");
    } finally {
      setBusy(false);
      onDone();
    }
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

/**
 * End of Semana, under «Eso es todo. Buen provecho.»: while the reminders were never offered nor
 * set, one quiet link that opens the offer. «Ahora no» hides it for good.
 */
export function RemindersLine() {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  // Once opened, the sheet stays mounted so it can slide out after the answer hides the link.
  const [used, setUsed] = useState(false);
  const answers = useOfferAnswers(() => setOpen(false));
  if (!answers.offer && !used) return null;
  return (
    <>
      {answers.offer && (
        <Button
          variant="link"
          label="¿Te avisamos qué cocinar cada día?"
          onPress={() => {
            setUsed(true);
            setOpen(true);
          }}
          style={s.line}
        />
      )}
      {used && (
        <Sheet
          fit
          open={open}
          onClose={() => setOpen(false)}
          title={OFFER_TITLE}
          footer={<OfferButtons busy={answers.busy} onAccept={answers.accept} onDismiss={answers.dismiss} />}
        >
          <ReminderPitch />
        </Sheet>
      )}
    </>
  );
}

const useStyles = makeStyles(() => ({
  gap12: { gap: 12, marginTop: 4 },
  pitchRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  fill: { flex: 1 },
  gap8: { gap: 8 },
  center: { alignSelf: "center" },
  line: { alignSelf: "center", marginTop: 8 },
}));
