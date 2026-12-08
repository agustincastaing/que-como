// Tiempo (only when editing from Vos).

import { View } from "react-native";
import { OptionCard } from "@/components/ui";
import type { Draft } from "../draft";
import type { StepProps } from "./shared";
import { makeStyles } from "@/theme";

const TIMES: { id: Draft["time"]; label: string; helper: string }[] = [
  { id: "rapido", label: "Poco", helper: "Hasta 30 minutos entre semana" },
  { id: "normal", label: "Normal", helper: "Hasta 1 hora" },
  { id: "sin-apuro", label: "Sin apuro", helper: "Me gusta cocinar, aunque lleve rato" },
];

export function TiempoStep({ d, set }: StepProps) {
  const s = useStyles();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Tiempo para cocinar" style={s.gap10}>
      {TIMES.map(({ id, label, helper }) => (
        <OptionCard key={id} selected={d.time === id} onPress={() => set({ time: id })} label={label} helper={helper} />
      ))}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  gap10: { gap: 10 },
}));
