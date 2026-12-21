// 5 · Dieta.

import { View } from "react-native";
import { OptionTile } from "@/components/ui";
import { catalog } from "@/lib/catalog";
import { DIET_LABEL } from "@/lib/derive";
import { eligibleRecipes } from "@/lib/planner";
import type { Diet } from "@/lib/types";
import { baseProfile } from "../draft";
import type { StepProps } from "./shared";
import { makeStyles } from "@/theme";

const DIETS: { id: Diet; helper: string }[] = [
  { id: "omnivoro", helper: "Carne, pollo, pescado y verdura" },
  { id: "vegetariano", helper: "Sin carne ni pescado" },
  { id: "vegano", helper: "Nada de origen animal" },
  { id: "pescetariano", helper: "Pescado sí, carne no" },
];

export function DietaStep({ d, set }: StepProps) {
  const s = useStyles();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Cómo comen" style={s.grid}>
      {DIETS.map(({ id, helper }) => {
        const n = eligibleRecipes({ ...baseProfile(d), diet: id, dislikedProteins: [], dislikedIngredients: [] }, catalog).length;
        return (
          <OptionTile
            key={id}
            selected={d.diet === id}
            disabled={n === 0 && d.diet !== id}
            onPress={() => set({ diet: id })}
            label={DIET_LABEL[id]}
            helper={n ? helper : "Todavía no tenemos recetas así sin lo que sacaste"}
          />
        );
      })}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
}));
