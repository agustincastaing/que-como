// 5 · Dieta.

import { View } from "react-native";
import { Chip, OptionTile, T } from "@/components/ui";
import { Check } from "@/components/ui/icons";
import { catalog } from "@/lib/catalog";
import { DIET_LABEL } from "@/lib/derive";
import { eligibleRecipes } from "@/lib/planner";
import type { Diet } from "@/lib/types";
import { baseProfile } from "../draft";
import type { StepProps } from "./shared";
import { makeStyles, useColors } from "@/theme";

const DIETS: { id: Diet; helper: string }[] = [
  { id: "omnivoro", helper: "Carne, pollo, pescado y verdura" },
  { id: "vegetariano", helper: "Sin carne ni pescado" },
  { id: "vegano", helper: "Nada de origen animal" },
  { id: "pescetariano", helper: "Pescado sí, carne no" },
];

export function DietaStep({ d, set }: StepProps) {
  const s = useStyles();
  const c = useColors();
  const check = <Check size={16} strokeWidth={2.8} color={c.onCobalt} />;
  return (
    <View>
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
      <T v="label" tone="muted" style={s.wish}>
        Si querés:
      </T>
      <View style={s.grid}>
        {/* Off is absent, not false: a profile saved before these existed still compares equal to itself. */}
        <Chip label="Más verdura" selected={!!d.moreVeg} icon={d.moreVeg ? check : undefined} onPress={() => set({ moreVeg: d.moreVeg ? undefined : true })} />
        {d.diet === "omnivoro" && (
          <Chip label="Menos carne roja" selected={!!d.lessRedMeat} icon={d.lessRedMeat ? check : undefined} onPress={() => set({ lessRedMeat: d.lessRedMeat ? undefined : true })} />
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles(() => ({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  wish: { marginTop: 18, marginBottom: 8 },
}));
