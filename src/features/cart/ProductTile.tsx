import { Image } from "expo-image";
import { Beef, Carrot, Croissant, Fish, Ham, Milk, Package, Snowflake } from "@/components/ui/icons";
import { useState } from "react";
import { View } from "react-native";
import { cotoImage } from "@/lib/stores/coto";
import type { StoreProduct } from "@/lib/stores/types";
import type { IngredientCategory } from "@/lib/types";
import { radius, useColors } from "@/theme";

const AISLE_ICON: Record<IngredientCategory, typeof Carrot> = {
  verduleria: Carrot,
  carniceria: Beef,
  pescaderia: Fish,
  fiambreria: Ham,
  lacteos: Milk,
  almacen: Package,
  panaderia: Croissant,
  congelados: Snowflake,
};

/** The packshot URL a tile of `size` pt loads (at 3x): what the list prefetches too. */
export function tileImage(product: StoreProduct | undefined, size = 48) {
  return product?.image ? cotoImage(product.image, (size - 12) * 3) : undefined;
}

/** Store packshot on white, or the aisle icon when there is none. */
export function ProductTile({ product, category, size = 48 }: { product?: StoreProduct; category: IngredientCategory; size?: number }) {
  const c = useColors();
  const uri = tileImage(product, size);
  // Per image, so a row that changes product starts clean. Until it paints the tile stays the quiet aisle colour, never a white hole.
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const Icon = AISLE_ICON[category];
  const show = !!uri && failed !== uri;
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ width: size, height: size, borderRadius: radius.sm, overflow: "hidden", backgroundColor: show && loaded === uri ? c.white : c.enamelSunken, alignItems: "center", justifyContent: "center" }}
    >
      {show ? (
        <Image
          source={{ uri }}
          style={{ width: size - 12, height: size - 12 }}
          contentFit="contain"
          cachePolicy="memory-disk"
          // Cached packshots appear at once; only a first download fades in.
          transition={{ duration: 160, skipOnCacheHit: "all" }}
          onLoad={() => setLoaded(uri)}
          onError={() => setFailed(uri)}
        />
      ) : (
        <Icon size={size / 2} strokeWidth={1.6} color={c.inkFaint} />
      )}
    </View>
  );
}
