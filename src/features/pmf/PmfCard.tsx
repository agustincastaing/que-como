// The product–market-fit question at the end of Semana (lib/pmf-survey.ts): a
// quiet card, never a modal, and never on top of the reminders offer (only one
// end-of-week offer at a time, decided when the week opens).

import { useEffect, useState } from "react";
import { View } from "react-native";
import { Button, T, tapHaptic } from "@/components/ui";
import { track, type PmfAnswer } from "@/lib/analytics";
import { answerPmf, dismissPmf, usePmfEligible } from "@/lib/pmf-survey";
import { useReminderOffer } from "@/lib/reminder-offer";
import { showToast } from "@/lib/ui-store";
import { makeStyles, radius } from "@/theme";

export const PMF_QUESTION = "¿Cómo te sentirías si ya no pudieras usar Qué Como?";

const ANSWERS: { id: Exclude<PmfAnswer, "no_uso">; label: string }[] = [
  { id: "muy", label: "Muy decepcionado/a" },
  { id: "algo", label: "Algo decepcionado/a" },
  { id: "nada", label: "Nada decepcionado/a" },
];

/**
 * Shows when the person may be asked and the reminders aren't being offered. Decided once per visit
 * to Semana: answering the reminders here doesn't bring the question up right after.
 */
export function PmfCard() {
  const eligible = usePmfEligible();
  const reminders = useReminderOffer();
  const [slot, setSlot] = useState<boolean | null>(null);
  if (slot === null && reminders.decided && (eligible || reminders.offer)) setSlot(eligible && !reminders.offer);
  const [done, setDone] = useState(false);
  const show = slot === true && !done;

  useEffect(() => {
    if (show) track("PMF Survey Shown");
  }, [show]);

  if (!show) return null;
  const answer = (a: PmfAnswer) => {
    tapHaptic();
    answerPmf(a);
    setDone(true);
    showToast("Gracias. Nos ayuda a saber si vamos bien.");
  };
  const later = () => {
    dismissPmf();
    setDone(true);
  };
  return <PmfQuestion onAnswer={answer} onLater={later} />;
}

export function PmfQuestion({ onAnswer, onLater }: { onAnswer: (a: PmfAnswer) => void; onLater: () => void }) {
  const s = useStyles();
  return (
    <View style={s.card}>
      <T v="title" accessibilityRole="header">
        {PMF_QUESTION}
      </T>
      <T v="bodySm" tone="muted" style={s.marginTop4}>
        Una sola pregunta, para saber si vamos bien.
      </T>
      <View style={s.answers}>
        {ANSWERS.map((a) => (
          <Button key={a.id} variant="secondary" fullWidth label={a.label} onPress={() => onAnswer(a.id)} />
        ))}
      </View>
      <View style={s.links}>
        <Button variant="link" label="Ya no la uso" onPress={() => onAnswer("no_uso")} />
        <Button variant="link" label="Ahora no" onPress={onLater} accessibilityHint="Te lo preguntamos más adelante" />
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  card: { marginTop: 24, padding: 16, borderRadius: radius.lg, borderWidth: 1, borderColor: c.line },
  answers: { gap: 8, marginTop: 16 },
  links: { flexDirection: "row", justifyContent: "space-between", marginTop: 8 },
  marginTop4: { marginTop: 4 },
}));
