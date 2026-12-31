// "Cambiar la cena del miércoles": alternatives for one slot, one tap swaps and
// closes (undo toast from applySwap). Web: components/plan/SwapSheet.tsx.

import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { Button, DishPhoto, Sheet, T, tapHaptic, Tappable, useOncePerOpen } from "@/components/ui";
import { Ban } from "@/components/ui/icons";
import { getState } from "@/lib/app-state";
import { catalog, recipesById } from "@/lib/catalog";
import { type ResolvedLine, resolveCart } from "@/lib/cart";
import type { CartRequestBody } from "@/lib/cart-client";
import { choiceKey } from "@/lib/cart-tweaks";
import { planDate, slotKey, vegToSay, weekdayName } from "@/lib/derive";
import type { Pantry } from "@/lib/pantry";
import { isEligible, swapCandidates } from "@/lib/planner";
import { swapCost, swapLines } from "@/lib/swap-cost";
import type { MealType, Plan, Profile, Recipe } from "@/lib/types";
import { useSwapHistory } from "@/lib/ui-store";
import { recentRecipeIds } from "@/lib/weeks";
import { HIT, makeStyles, radius, useColors } from "@/theme";
import { formatMinutes } from "@/lib/format";
import { afterSheet, applySwap } from "./actions";
import { removeRecipe } from "./removed";
import { swapPriceText } from "./money";

/** `source`: where the swap was asked from (analytics: «Meal Swapped».source). */
export type Slot = { day: number; meal: MealType; source?: "row" | "menu" | "recipe" };

interface Props {
  plan: Plan;
  profile: Profile;
  open: boolean;
  /** The last slot asked for; kept while the sheet animates out. */
  slot: Slot | null;
  /** The store's last answer per ingredient (the cart's `known`): what each changed line costs there. */
  known: (ingredientId: string) => ResolvedLine | undefined;
  /** The week's cart, as asked to the store: where and how the prices still missing are asked. */
  request: CartRequestBody | null;
  /** What's at home and amounts set by hand: the cart leaves them out or uses them, so the swap does too. */
  pantry: Pantry;
  qtyOverride: Record<string, number>;
  /** Products picked by hand, per store and ingredient. */
  productChoice: Record<string, string>;
  onClose: () => void;
}

const answerKey = (l: { ingredientId: string; needed: number }) => `${l.ingredientId}|${l.needed}`;

const FIRST = 4;
// "Mostrame otras" rows ease in; the first four arrive with the sheet.
const MORE_IN = FadeIn.duration(220).reduceMotion(ReduceMotion.System);

export function SwapSheet({ plan, profile, open, slot, known, request, pantry, qtyOverride, productChoice, onClose }: Props) {
  const s = useStyles();
  const c = useColors();
  const [shown, setShown] = useState(FIRST);
  const history = useSwapHistory();
  // The sheet takes a moment to leave: a second tap in that window must not swap twice.
  const take = useOncePerOpen(open);

  // Candidates are computed when a slot opens, so the list doesn't reshuffle under the finger
  // (the plan changes as soon as a swap lands).
  // Each opening passes a new slot object, so reopening the same slot recomputes.
  const [cached, setCached] = useState<{ slot: Slot | null; seed: number; list: Recipe[] }>({ slot: null, seed: 0, list: [] });
  if (slot && open && (cached.slot !== slot || cached.seed !== plan.seed)) {
    setCached({ slot, seed: plan.seed, list: swapCandidates(plan, slot.day, slot.meal, profile, catalog, 12, recentRecipeIds(getState().history)) });
    setShown(FIRST);
  }
  const candidates = cached.slot === slot ? cached.list : [];

  // The store's price for what the dishes on show would change, so the figure here is the one the total lands on. Asked
  // on the side (cart.ts, not the cart's own lines): nothing of the week moves behind the sheet.
  const dishes = candidates.slice(0, shown).map((r) => r.id);
  const onShow = open && slot ? `${plan.id}:${slotKey(slot)}:${dishes.join(",")}` : null;
  const [answers, setAnswers] = useState<ReadonlyMap<string, ResolvedLine>>(new Map());
  const askPrices = useEffectEvent((cancelled: () => boolean) => {
    if (!request || !slot) return;
    const lines = swapLines({ plan, day: slot.day, meal: slot.meal, pantry, qtyOverride }, dishes).map((l) => ({ ...l, preferredSku: productChoice[choiceKey(request.store, l.ingredientId)] }));
    if (!lines.length) return;
    resolveCart({ ...request, lines }, { cancelled, side: true })
      // A line the store failed on, or that has to wait, isn't an answer.
      .then((r) => !cancelled() && setAnswers(new Map(r.lines.flatMap((line, i) => (line.status === "error" || line.status === "pending" ? [] : [[answerKey(lines[i]), line] as const])))))
      .catch(() => {});
  });
  useEffect(() => {
    if (!onShow) return;
    let gone = false;
    askPrices(() => gone);
    return () => {
      gone = true;
      setAnswers(new Map());
    };
  }, [onShow]);
  const priced = (ingredientId: string, needed: number) => answers.get(answerKey({ ingredientId, needed }));

  if (!slot) {
    return (
      <Sheet open={false} onClose={onClose} title="Cambiar comida">
        {null}
      </Sheet>
    );
  }

  const current = plan.meals.find((m) => m.day === slot.day && m.meal === slot.meal);
  const currentRecipe = current ? recipesById.get(current.recipeId) : undefined;
  const visible = candidates.slice(0, shown);

  // With a small pool the list includes dishes already in the week: say which day.
  const inPlan = new Map<string, number[]>();
  for (const m of plan.meals) {
    if (m.fromLeftovers || (m.day === slot.day && m.meal === slot.meal)) continue;
    inPlan.set(m.recipeId, [...(inPlan.get(m.recipeId) ?? []), m.day]);
  }
  const alreadyPhrase = (days: number[]) =>
    days.length > 1 ? `Ya está ${days.length} veces en la semana` : `Ya está el ${weekdayName(planDate(plan, days[0])).toLowerCase()}`;
  const before = (history[slotKey(slot)] ?? [])
    .filter((id) => id !== current?.recipeId)
    .map((id) => recipesById.get(id))
    // The household may have changed since (a new allergy from Vos): what no longer fits isn't offered back.
    .filter((r): r is Recipe => !!r && isEligible(r, profile));

  const dayName = weekdayName(planDate(plan, slot.day)).toLowerCase();
  const title = `${slot.meal === "cena" ? "Cambiar la cena" : "Cambiar el almuerzo"} del ${dayName}`;

  const pick = (id: string) => {
    if (!take()) return;
    tapHaptic();
    onClose();
    // The week changes once the sheet is gone, so the new dish sets down in view (and the toast isn't doubled inside the modal).
    const { week, estimated } = swapCost({ plan, day: slot.day, meal: slot.meal, pantry, qtyOverride, known, priced }, id);
    const meta = { source: slot.source ?? "row", ...(estimated ? {} : { priceDelta: Math.round(week) }) } as const;
    afterSheet(() => applySwap(getState().plan ?? plan, slot.day, slot.meal, id, meta));
  };

  const remove = () => {
    if (!currentRecipe || !take()) return;
    tapHaptic();
    onClose();
    afterSheet(() => removeRecipe(currentRecipe.id, "swap", slot));
  };

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {currentRecipe && (
        <View style={s.current}>
          <DishPhoto recipe={currentRecipe} decorative thumb style={s.thumb} />
          <View style={s.fillShrink}>
            <T v="caps">Ahora</T>
            <T v="title" numberOfLines={2} style={s.marginTop4}>
              {currentRecipe.name}
            </T>
            {/* The only dish the household has left can't go. */}
            {candidates.length > 0 && (
              <Button
                label="No proponerlo más"
                variant="quiet"
                icon={<Ban size={16} color={c.inkMuted} />}
                accessibilityLabel={`No proponerlo más: ${currentRecipe.name}`}
                accessibilityHint="Lo cambia por otro. Queda en Vos por si lo querés de vuelta"
                onPress={remove}
                style={s.remove}
              />
            )}
          </View>
        </View>
      )}

      {visible.length ? (
        <View>
          {/* Said once here, so each row carries only its figure. */}
          <T v="label" tone="muted" accessibilityRole="header" style={s.listHead}>
            Cuánto cambia tu semana
          </T>
          {visible.map((r, i) => {
            // What the week's cart changes by (the cart after the swap minus the cart now), not a per-portion difference.
            const { text: price, cheaper } = swapPriceText(swapCost({ plan, day: slot.day, meal: slot.meal, pantry, qtyOverride, known, priced }, r.id));
            const already = inPlan.get(r.id);
            const veg = vegToSay(r, profile);
            return (
              <Animated.View key={r.id} entering={i >= FIRST ? MORE_IN : undefined}>
              <Tappable
                onPress={() => pick(r.id)}
                accessibilityRole="button"
                accessibilityLabel={`${r.name}. ${formatMinutes(r.timeMinutes)}, ${price}${veg ? `, ${veg} gramos de verdura por porción` : ""}${already ? `. ${alreadyPhrase(already)}` : ""}`}
                accessibilityHint="Cambia la comida y cierra"
                style={[s.option, i > 0 && s.divider]}
              >
                <DishPhoto recipe={r} decorative thumb style={s.thumb} />
                <View style={s.fillShrink}>
                  <T v="title" numberOfLines={2}>
                    {r.name}
                  </T>
                  <T v="meta" tone="muted" style={s.marginTop4}>
                    {formatMinutes(r.timeMinutes)} ·{" "}
                    <T v="meta" tone={cheaper ? "albahaca" : "muted"} tabular>
                      {price.replace(" en la semana", "")}
                    </T>
                  </T>
                  {veg && (
                    <T v="meta" tone="muted" style={s.marginTop2}>
                      {veg} g de verdura
                    </T>
                  )}
                  {already && (
                    <T v="meta" tone="faint" style={s.marginTop2}>
                      {alreadyPhrase(already)}
                    </T>
                  )}
                </View>
              </Tappable>
              </Animated.View>
            );
          })}
        </View>
      ) : (
        <T v="bodySm" tone="muted" center style={s.paddingVertical32}>
          No encontramos otras recetas que respeten todo lo que nos dijiste.
        </T>
      )}

      {candidates.length > shown && (
        <Button label="Mostrame otras" variant="secondary" fullWidth style={s.marginTop12} onPress={() => setShown((n) => n + 3)} />
      )}

      {before.length > 0 && (
        <View style={s.marginTop16}>
          <T v="label" tone="muted" accessibilityRole="header">
            Lo que tenías antes
          </T>
          {before.map((r) => (
            <Tappable
              key={r.id}
              onPress={() => pick(r.id)}
              accessibilityRole="button"
              accessibilityLabel={`Volver a ${r.name}`}
              style={s.beforeRow}
            >
              <T v="body" tone="faint" numberOfLines={1} style={s.struck}>
                {r.name}
              </T>
              <T v="label" style={s.underline}>
                Volver
              </T>
            </Tappable>
          ))}
        </View>
      )}
    </Sheet>
  );
}

const useStyles = makeStyles((c) => ({
  current: { flexDirection: "row", alignItems: "center", gap: 16, paddingTop: 8, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: c.line },
  thumb: { width: 80, height: 80, borderRadius: radius.md },
  remove: { alignSelf: "flex-start", paddingHorizontal: 0 },
  option: { flexDirection: "row", alignItems: "center", gap: 16, paddingVertical: 14, minHeight: HIT },
  divider: { borderTopWidth: 1, borderTopColor: c.line },
  listHead: { marginTop: 16, marginBottom: 2 },
  beforeRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  struck: { flex: 1, textDecorationLine: "line-through" },
  fillShrink: { flex: 1, minWidth: 0 },
  marginTop4: { marginTop: 4 },
  marginTop2: { marginTop: 2 },
  paddingVertical32: { paddingVertical: 32 },
  marginTop12: { marginTop: 12 },
  marginTop16: { marginTop: 16 },
  underline: { textDecorationLine: "underline" },
}));
