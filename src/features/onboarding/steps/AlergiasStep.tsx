// 4 · Restricciones (alergias).

import { Check } from "@/components/ui/icons";
import { View } from "react-native";
import { Chip } from "@/components/ui";
import type { Allergen } from "@/lib/types";
import { makeStyles, useColors } from "@/theme";
import type { StepProps } from "./shared";

export const ALLERGEN_OPTIONS: { id: Allergen; label: string }[] = [
  { id: "gluten", label: "Sin TACC" },
  { id: "lacteos", label: "Lactosa" },
  { id: "huevo", label: "Huevo" },
  { id: "mani", label: "Maní" },
  { id: "frutos_secos", label: "Frutos secos" },
  { id: "pescado", label: "Pescado" },
  { id: "mariscos", label: "Mariscos" },
  { id: "soja", label: "Soja" },
  { id: "sesamo", label: "Sésamo" },
];

export function AlergiasStep({ d, set }: StepProps) {
  const s = useStyles();
  const c = useColors();
  const toggle = (a: Allergen) => set({ avoidAllergens: d.avoidAllergens.includes(a) ? d.avoidAllergens.filter((x) => x !== a) : [...d.avoidAllergens, a] });
  return (
    <View accessibilityLabel="Restricciones" style={s.wrap}>
      {ALLERGEN_OPTIONS.map(({ id, label }) => {
        const on = d.avoidAllergens.includes(id);
        return <Chip key={id} label={label} selected={on} onPress={() => toggle(id)} icon={on ? <Check size={16} strokeWidth={2.8} color={c.onCobalt} /> : undefined} />;
      })}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
}));
