// In the recipe: why the planner doesn't propose this dish here, and the way back when it was taken out by hand.
// An allergy has its own notice there (RecipeScreen), in red and with nothing to add back.

import { useState } from "react";
import { AccessibilityInfo, Platform, View } from "react-native";
import { Button, T } from "@/components/ui";
import { Ban, Check } from "@/components/ui/icons";
import { restoreRecipe, undoRestore } from "@/features/plan/removed";
import type { Profile, Recipe } from "@/lib/types";
import { makeStyles, useColors } from "@/theme";
import { outReason } from "./library";

const BACK = "Puede volver a salir en tu semana.";
const REMOVED = "Lo sacaste. Si lo sumás, puede volver a salir.";
/** iOS has no live regions: the button that was pressed is gone, so the change is said. */
const say = (text: string) => {
  if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
};

export function OutNotice({ recipe, profile }: { recipe: Recipe; profile: Profile }) {
  const s = useStyles();
  const c = useColors();
  /** Added back from here: the notice stays, with its undo. */
  const [back, setBack] = useState(false);
  const out = outReason(recipe, profile);
  if (out?.kind === "allergy" || (!out && !back)) return null;
  const byHand = !out || out.kind === "removed";
  return (
    <View style={s.notice}>
      {out ? <Ban size={18} color={c.inkMuted} style={s.icon} /> : <Check size={18} strokeWidth={2.4} color={c.albahaca} style={s.icon} />}
      <T v="bodySm" tone={out ? "muted" : "albahaca"} accessibilityLiveRegion="polite" style={s.text}>
        {!out ? BACK : byHand ? REMOVED : `${out.text}: no te lo proponemos. Lo que comen se cambia en Vos.`}
      </T>
      {out?.kind === "removed" && (
        <Button
          label="Sumar"
          variant="secondary"
          accessibilityLabel={`Sumar ${recipe.name}`}
          onPress={() => {
            setBack(true);
            restoreRecipe(recipe.id);
            say(BACK);
          }}
        />
      )}
      {!out && (
        <Button
          label="Deshacer"
          variant="quiet"
          accessibilityLabel={`Deshacer: ${recipe.name}`}
          onPress={() => {
            setBack(false);
            undoRestore(recipe.id, "recipe");
            say(REMOVED);
          }}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  notice: { marginTop: 12, flexDirection: "row", alignItems: "center", gap: 8 },
  icon: { flexShrink: 0 },
  text: { flex: 1, minWidth: 0 },
}));
