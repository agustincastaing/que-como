import { Check, TriangleAlert } from "@/components/ui/icons";
import { memo, useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, { Easing, interpolateColor, LinearTransition, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { Skeleton, T, Tappable } from "@/components/ui";
import { ingredientsById } from "@/lib/catalog";
import { formatArs, formatQty } from "@/lib/format";
import { HIT, makeStyles, useColors } from "@/theme";
import { saysGluten } from "@/lib/stores/match";
import { cleanName, type DisplayLine, needsTaccCheck, packLabel, usedByPhrase } from "./model";
import { ProductTile } from "./ProductTile";

/** Rows glide to their new spot when one is ticked (or a recipe is focused); Reduce Motion makes it a cut. */
const MOVE = LinearTransition.duration(240).easing(Easing.out(Easing.cubic)).reduceMotion(ReduceMotion.System);
const FADE = { duration: 180, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.System } as const;

interface Props {
  line: DisplayLine;
  /** Another meal is in focus and this line isn't part of it. */
  dimmed?: boolean;
  /** The store hasn't answered for this line yet: only its price shows as loading. */
  loading?: boolean;
  /** Celiac household: say when we can't confirm the product is Sin TACC. */
  celiac?: boolean;
  /**
   * Stable callbacks that take the ingredient, so unchanged rows skip re-rendering when another is ticked.
   * `onHave` owns the tap's haptic: the tick, or the outcome when the tap completes an aisle or crosses the budget (feedback.ts).
   */
  onHave: (ingredientId: string, have: boolean) => void;
  onOpen: (ingredientId: string) => void;
}

/** One list row: checkbox ("ya lo tengo"), thumbnail, name, pack and what it's for, price. The row opens the detail sheet. */
export const CartLine = memo(function CartLine({ line, dimmed, loading, celiac, onHave, onOpen }: Props) {
  const s = useStyles();
  const c = useColors();
  const r = line.resolved;
  const p = r?.status === "ok" ? r.product : undefined;
  const missing = !line.have && !!r && r.status !== "ok";
  const name = p ? cleanName(p.name) : line.name;
  const tacc = !line.have && !!celiac && needsTaccCheck(line, p);
  const gluten = tacc && !!p && saysGluten(p.name);
  const unconfirmed = tacc && !gluten;
  const pack = packLabel(line);
  const forWhat = usedByPhrase(line.usedBy);
  const ing = ingredientsById.get(line.ingredientId);
  // Part of it is at home (Despensa): the pack is what's left to buy.
  const atHome = !line.have && line.estimate.fromPantry && ing ? `tenés ${formatQty(line.estimate.fromPantry, ing.pack.unit)}` : "";
  // On screen: what to buy. Which dishes it is for is one tap away (the strip above, or the row's sheet); it is still spoken.
  const meta = [pack, atHome].filter(Boolean).join(" · ");
  const pricing = loading && !line.have;
  const lower = line.name.toLowerCase();

  // Dim and checkbox ease between states instead of snapping.
  const target = line.have ? 0.5 : dimmed ? 0.4 : 1;
  const opacity = useSharedValue(target);
  const checked = useSharedValue(line.have ? 1 : 0);
  useEffect(() => {
    opacity.value = withTiming(target, FADE);
    checked.value = withTiming(line.have ? 1 : 0, FADE);
  }, [target, line.have, opacity, checked]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const markStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(checked.value, [0, 1], [`${c.cobalt}00`, c.cobalt]),
    borderColor: interpolateColor(checked.value, [0, 1], [c.lineStrong, c.cobalt]),
  }));
  const tick = useAnimatedStyle(() => ({ opacity: checked.value, transform: [{ scale: 0.6 + 0.4 * checked.value }] }));

  const spoken = [
    name,
    tacc ? (gluten ? "El nombre dice que tiene gluten" : "No pudimos confirmar que sea sin TACC") : "",
    meta,
    forWhat,
    pricing ? "Cargando precio" : formatArs(line.price),
    missing ? "precio estimado" : "",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <Animated.View layout={MOVE} style={[s.row, fade]}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: !!line.have }}
        accessibilityLabel={`Ya tengo ${lower}`}
        onPress={() => onHave(line.ingredientId, !line.have)}
        style={s.check}
      >
        <Animated.View style={[s.mark, markStyle]}>
          <Animated.View style={tick}>
            <Check size={16} strokeWidth={3} color={c.onCobalt} />
          </Animated.View>
        </Animated.View>
      </Pressable>
      <Tappable
        accessibilityRole="button"
        accessibilityLabel={line.have ? `Volver a sumar ${lower}` : spoken}
        accessibilityHint={line.have ? undefined : "Abre el detalle del producto"}
        onPress={() => {
          if (line.have) onHave(line.ingredientId, false);
          else onOpen(line.ingredientId);
        }}
        style={s.body}
      >
        <ProductTile product={p} category={line.category} />
        <View style={s.text}>
          <T weight="semibold" numberOfLines={2} style={[s.name, line.have && s.struck]}>
            {/* A name that says gluten: the warning leads the name. */}
            {gluten && (
              <>
                <TriangleAlert size={14} color={c.tomateInk} />{" "}
              </>
            )}
            {name}
          </T>
          {(!!meta || unconfirmed) && (
            <T v="meta" tone="faint" numberOfLines={1} style={s.marginTop2}>
              {/* Unconfirmed sin TACC: the mark and its two words lead the line under the name (never cut, the names stay aligned, and it reads without the notice above in sight). */}
              {unconfirmed && (
                <>
                  <TriangleAlert size={12} color={c.yemaInk} /> ¿Sin TACC?{meta ? " · " : ""}
                </>
              )}
              {meta}
            </T>
          )}
        </View>
        <View style={s.price}>
          {pricing ? (
            <Skeleton width={64} height={20} />
          ) : (
            <T weight="semibold" tabular style={s.alignRight}>
              {formatArs(line.price)}
            </T>
          )}
          {missing && (
            <T v="meta" tone="faint" weight="medium" style={s.alignRight}>
              estimado
            </T>
          )}
        </View>
      </Tappable>
    </Animated.View>
  );
}, sameRow);

/**
 * buildLines() makes a fresh DisplayLine for every row on each change (a tick, a new price), so
 * the default shallow compare re-rendered all ~40 rows (and their animated styles) per tap.
 * Compare what the row actually shows: resolved lines are stable objects from the line cache.
 */
function sameRow(a: Props, b: Props) {
  const x = a.line;
  const y = b.line;
  return (
    a.dimmed === b.dimmed &&
    a.loading === b.loading &&
    a.celiac === b.celiac &&
    a.onHave === b.onHave &&
    a.onOpen === b.onOpen &&
    (x === y ||
      (x.ingredientId === y.ingredientId &&
        x.name === y.name &&
        x.category === y.category &&
        x.resolved === y.resolved &&
        x.price === y.price &&
        x.source === y.source &&
        !!x.have === !!y.have &&
        x.estimate.needed === y.estimate.needed &&
        x.estimate.packs === y.estimate.packs &&
        x.estimate.weightToBuy === y.estimate.weightToBuy &&
        x.estimate.fromPantry === y.estimate.fromPantry &&
        x.usedBy.join() === y.usedBy.join()))
  );
}

/** A row-shaped placeholder while the app state loads. */
export function CartRowSkeleton() {
  const s = useStyles();
  return (
    <View style={[s.row, s.skeletonRow]}>
      <Skeleton width={28} height={28} radius={14} />
      <Skeleton width={48} height={48} radius={12} />
      <View style={s.flex1Gap8}>
        <Skeleton width="75%" height={16} />
        <Skeleton width="33%" height={12} />
      </View>
      <Skeleton width={56} height={20} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: c.line },
  check: { width: HIT, minHeight: HIT, marginLeft: -8, alignItems: "center", justifyContent: "center", alignSelf: "stretch" },
  mark: { width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, borderColor: c.lineStrong, alignItems: "center", justifyContent: "center" },
  body: { flex: 1, minWidth: 0, minHeight: 72, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingLeft: 4 },
  text: { flex: 1, minWidth: 0 },
  name: { lineHeight: 20 },
  struck: { textDecorationLine: "line-through" },
  price: { flexShrink: 0, alignItems: "flex-end" },
  skeletonRow: { gap: 12, paddingVertical: 12 },
  marginTop2: { marginTop: 2 },
  alignRight: { textAlign: "right" },
  flex1Gap8: { flex: 1, gap: 8 },
}));
