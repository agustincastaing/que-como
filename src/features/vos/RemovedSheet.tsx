// Platos que sacaste: the dishes taken out with «No proponerlo más», last one first, each one tap from
// coming back. One added back keeps its row, with «Deshacer», until the sheet closes. Under them, how many more are out because of what the household doesn't eat, and where to change it.

import { useState } from "react";
import { View } from "react-native";
import { Button, DishPhoto, Row, Sheet, T } from "@/components/ui";
import { Ban } from "@/components/ui/icons";
import { catalog, recipesById } from "@/lib/catalog";
import { plural } from "@/lib/derive";
import { eligibleRecipes, isEligible } from "@/lib/planner";
import type { Profile, Recipe } from "@/lib/types";
import { makeStyles, radius, useColors } from "@/theme";
import { restoreRecipe, undoRestore } from "@/features/plan/removed";

/** The value of the row in Vos. */
export function removedSummary(profile: Profile) {
  const n = profile.removedRecipes?.length ?? 0;
  return n ? plural(n, "plato", "platos") : "Ninguno";
}

/** Dishes left out by «Lo que no comen» alone: an allergy or the diet isn't something to add back. */
export function dislikedCount(profile: Profile) {
  const any = { ...profile, removedRecipes: undefined };
  return eligibleRecipes({ ...any, dislikedProteins: [], dislikedIngredients: [] }, catalog).length - eligibleRecipes(any, catalog).length;
}

interface Props {
  open: boolean;
  onClose: () => void;
  profile: Profile;
  /** Opens «Lo que no comen». */
  onDislikes: () => void;
}

export function RemovedSheet({ open, onClose, profile, onDislikes }: Props) {
  const s = useStyles();
  const c = useColors();
  const removed = profile.removedRecipes ?? [];
  // The rows are the ones there were when it opened: nothing moves under the finger while adding several.
  const [opened, setOpened] = useState<{ open: boolean; ids: string[] }>({ open: false, ids: [] });
  if (opened.open !== open) setOpened({ open, ids: open ? [...removed].reverse() : opened.ids });
  const dishes = opened.ids.flatMap((id) => recipesById.get(id) ?? []);
  const disliked = dislikedCount(profile);
  return (
    <Sheet fit open={open} onClose={onClose} title="Platos que sacaste">
      <T v="bodySm" tone="muted" style={s.marginTop4}>
        {dishes.length ? "No te los proponemos más. El que sumes puede salir la próxima vez que armes la semana." : "Ninguno. Para sacar uno, tocá Cambiar en tu semana y elegí «No proponerlo más»."}
      </T>
      {dishes.length > 0 && (
        <View style={s.marginTop12}>
          {dishes.map((r, i) => (
            <RemovedRow key={r.id} recipe={r} first={i === 0} back={!removed.includes(r.id)} fits={isEligible(r, profile)} />
          ))}
        </View>
      )}
      {disliked > 0 && (
        <View style={s.marginTop12}>
          <Row icon={<Ban size={20} color={c.inkMuted} />} label="Por lo que no comen" value={plural(disliked, "plato", "platos")} hint="Abre lo que no comen para cambiarlo" onPress={onDislikes} />
        </View>
      )}
    </Sheet>
  );
}

/** `back`: added back while the sheet is open; `fits`: nothing else (the diet, an ingredient) leaves it out. */
function RemovedRow({ recipe, first, back, fits }: { recipe: Recipe; first: boolean; back: boolean; fits: boolean }) {
  const s = useStyles();
  return (
    <View style={[s.row, !first && s.rowLine]}>
      <DishPhoto recipe={recipe} decorative thumb style={s.thumb} />
      <View style={s.name}>
        <T v="title" numberOfLines={2}>
          {recipe.name}
        </T>
        {back && (
          <T v="meta" tone={fits ? "albahaca" : "muted"} accessibilityLiveRegion="polite" style={s.marginTop2}>
            {fits ? "Puede volver a salir" : "No entra en lo que comen"}
          </T>
        )}
      </View>
      {back ? (
        <Button label="Deshacer" variant="quiet" onPress={() => undoRestore(recipe.id)} accessibilityLabel={`Deshacer: ${recipe.name}`} style={s.undo} />
      ) : (
        <Button label="Sumar" variant="secondary" onPress={() => restoreRecipe(recipe.id)} accessibilityLabel={`Sumar ${recipe.name}`} style={s.add} />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line },
  thumb: { width: 56, height: 56, borderRadius: radius.md },
  name: { flex: 1, minWidth: 0 },
  add: { alignSelf: "center" },
  undo: { alignSelf: "center", paddingHorizontal: 8 },
  marginTop2: { marginTop: 2 },
  marginTop4: { marginTop: 4 },
  marginTop12: { marginTop: 12 },
}));
