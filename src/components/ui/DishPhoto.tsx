import { Image } from "expo-image";
import { useState } from "react";
import { type StyleProp, View, type ViewStyle } from "react-native";
import { RECIPE_IMAGES, RECIPE_THUMBS } from "@/lib/recipe-images";
import type { Recipe } from "@/lib/types";
import { makeStyles, useColors } from "@/theme";
import { EmptyPlate } from "./EmptyPlate";

interface Props {
  recipe: Pick<Recipe, "id" | "name" | "focus">;
  /** Size and radius come from style (width/height or aspectRatio, borderRadius). */
  style?: StyleProp<ViewStyle>;
  /** Decorative copies hide from assistive tech. */
  decorative?: boolean;
  /** Fade-in duration, ms. */
  transition?: number;
  /** Shown small (≤ 100 pt: rows, discs, sheets): the 300 px thumbnail instead of the 900 px hero, ~13× less memory decoded. */
  thumb?: boolean;
  /** In a list that scrolls fast: the GPU fits the photo to its box instead of the main thread redrawing it at that size each time it mounts. */
  fast?: boolean;
}

/** Dish photo (bundled asset) with crop focus and the empty-plate fallback. */
export function DishPhoto({ recipe, style, decorative, transition = 150, thumb = false, fast = false }: Props) {
  const s = useStyles();
  const c = useColors();
  // Keyed by id so a reused view (swap) doesn't inherit the previous photo's failure.
  const [failedId, setFailedId] = useState<string | null>(null);
  const failed = failedId === recipe.id;
  const source = (thumb ? RECIPE_THUMBS : RECIPE_IMAGES)[recipe.id] as number | undefined;
  // `focus` is the point of the photo to keep in frame, as "x% y%" ("76% 38%").
  const [x, y] = (recipe.focus ?? "50% 50%").split(" ");
  return (
    <View
      style={[{ overflow: "hidden", backgroundColor: c.enamelSunken, alignItems: "center", justifyContent: "center" }, style]}
      accessible={!decorative}
      accessibilityRole={decorative ? undefined : "image"}
      accessibilityLabel={decorative ? undefined : recipe.name}
      importantForAccessibility={decorative ? "no-hide-descendants" : "yes"}
    >
      <EmptyPlate size={72} />
      {source && !failed && (
        <Image
          source={source}
          style={s.cover}
          contentFit="cover"
          contentPosition={{ left: x, top: y }}
          transition={transition}
          // Default is "disk": no memory cache, so every remount (list scroll, tab, swap) decodes again and replays the fade over the plate.
          cachePolicy="memory-disk"
          allowDownscaling={!fast}
          onError={() => setFailedId(recipe.id)}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  cover: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
}));
