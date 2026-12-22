// Platos que sacaste: the dishes taken out with «No proponerlo más», last one first, each one tap from
// coming back. Under them, how many more are out because of what the household doesn't eat, and where to change it.

import { View } from "react-native";
import Animated, { Easing, FadeOut, LinearTransition, ReduceMotion } from "react-native-reanimated";
import { Button, DishPhoto, Row, Sheet, T } from "@/components/ui";
import { Ban } from "@/components/ui/icons";
import { catalog, recipesById } from "@/lib/catalog";
import { plural } from "@/lib/derive";
import { eligibleRecipes } from "@/lib/planner";
import type { Profile, Recipe } from "@/lib/types";
import { DUR, makeStyles, radius, useColors } from "@/theme";
import { restoreRecipe } from "@/features/plan/removed";

/** As in the pantry: a row added back fades and the ones under it glide up. Reduce Motion: a cut. */
const MOVE = LinearTransition.duration(240).easing(Easing.out(Easing.cubic)).reduceMotion(ReduceMotion.System);
const LEAVE = FadeOut.duration(DUR.state).reduceMotion(ReduceMotion.System);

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
  const dishes = [...(profile.removedRecipes ?? [])].reverse().flatMap((id) => recipesById.get(id) ?? []);
  const disliked = dislikedCount(profile);
  return (
    <Sheet fit open={open} onClose={onClose} title="Platos que sacaste">
      <T v="bodySm" tone="muted" style={s.marginTop4}>
        {dishes.length ? "No te los proponemos más. El que sumes puede salir la próxima vez que armes la semana." : "Ninguno. Para sacar uno, tocá Cambiar en tu semana y elegí «No proponerlo más»."}
      </T>
      {dishes.length > 0 && (
        <View style={s.marginTop12}>
          {dishes.map((r, i) => (
            <RemovedRow key={r.id} recipe={r} first={i === 0} />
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

function RemovedRow({ recipe, first }: { recipe: Recipe; first: boolean }) {
  const s = useStyles();
  return (
    <Animated.View layout={MOVE} exiting={LEAVE} style={[s.row, !first && s.rowLine]}>
      <DishPhoto recipe={recipe} decorative thumb style={s.thumb} />
      <T v="title" numberOfLines={2} style={s.name}>
        {recipe.name}
      </T>
      <Button label="Sumar" variant="secondary" onPress={() => restoreRecipe(recipe.id)} accessibilityLabel={`Volver a sumar ${recipe.name}`} style={s.add} />
    </Animated.View>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line },
  thumb: { width: 56, height: 56, borderRadius: radius.md },
  name: { flex: 1, minWidth: 0 },
  add: { alignSelf: "center" },
  marginTop4: { marginTop: 4 },
  marginTop12: { marginTop: 12 },
}));
