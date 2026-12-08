// Casa (only when editing from Vos): what is already at home.

import { Check } from "@/components/ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion, useReducedMotion } from "react-native-reanimated";
import { Button, Chip, RollingNumber, softHaptic, T } from "@/components/ui";
import { catalog, ingredientsById } from "@/lib/catalog";
import { estimateFor, shortIngredientName } from "@/lib/derive";
import { formatArs } from "@/lib/format";
import { isEligible } from "@/lib/planner";
import { HIT, makeStyles, useColors } from "@/theme";
import { baseProfile, type Draft, finalProfile, planFor } from "../draft";
import type { StepProps } from "./shared";

const STAPLES = [
  "arroz", "fideos-spaghetti", "fideos-tirabuzon", "harina-000", "pan-rallado", "polenta", "pure-tomate", "tomate-perita-lata",
  "caldo-verdura", "lentejas", "huevos", "manteca", "leche", "queso-rallado", "cebolla", "ajo", "papa", "limon", "mostaza", "mayonesa", "salsa-soja", "levadura-seca",
];
/** "Tengo lo básico" ticks the staples one after another, this far apart, with a soft notch for each of the first few. */
const TICK_EVERY = 30;
const MAX_TICKS = 6;
const SWAP_IN = FadeIn.duration(220).reduceMotion(ReduceMotion.System);
const SWAP_OUT = FadeOut.duration(140).reduceMotion(ReduceMotion.System);

const BASICS = ["arroz", "fideos-spaghetti", "harina-000", "pan-rallado", "pure-tomate", "caldo-verdura", "ajo", "cebolla"];

export function CasaStep({ d, set }: StepProps) {
  const s = useStyles();
  const c = useColors();
  // haveAtHome doesn't change the plan: keep the plan generation out of every tap.
  const planKey = JSON.stringify({ ...d, haveAtHome: [] });
  const profile = useMemo(() => finalProfile(JSON.parse(planKey) as Draft), [planKey]);
  // Same profile + seed as the final plan, so these numbers are the real ones.
  const estimate = useMemo(() => estimateFor(planFor(profile, d.seed)), [profile, d.seed]);
  const inPlan = new Map(estimate.map((l) => [l.ingredientId, l.estCost]));
  const staples = STAPLES.filter((id) => ingredientsById.has(id) && (isEligibleIng(id, d) || inPlan.has(id))).sort(
    (a, b) => Number(inPlan.has(b)) - Number(inPlan.has(a)),
  );
  const saved = d.haveAtHome.reduce((sum, id) => sum + (inPlan.get(id) ?? 0), 0);
  const reduceMotion = useReducedMotion();
  // "Tengo lo básico" saves every staple at once (leaving mid-run must not lose any); only the chips
  // fill in one after another. `run` is that visual queue: ids past `shown` are saved but not lit yet.
  const [run, setRun] = useState<{ ids: string[]; shown: number } | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const stopRun = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setRun(null);
  };
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const lit = (id: string) => d.haveAtHome.includes(id) && !(run && run.ids.indexOf(id) >= run.shown);
  const toggle = (id: string) => {
    stopRun();
    set({ haveAtHome: d.haveAtHome.includes(id) ? d.haveAtHome.filter((x) => x !== id) : [...d.haveAtHome, id] });
  };
  const haveBasics = () => {
    stopRun();
    const adding = BASICS.filter((b) => staples.includes(b) && !d.haveAtHome.includes(b));
    if (!adding.length) return;
    softHaptic();
    set({ haveAtHome: [...d.haveAtHome, ...adding] });
    // With Reduce Motion they all light at once (one notch).
    if (reduceMotion || adding.length === 1) return;
    setRun({ ids: adding, shown: 1 });
    for (let i = 1; i < adding.length; i++) {
      timers.current.push(
        setTimeout(() => {
          if (i < MAX_TICKS) softHaptic();
          setRun(i === adding.length - 1 ? null : { ids: adding, shown: i + 1 });
        }, i * TICK_EVERY),
      );
    }
  };
  // The sentence and the saved figure crossfade, but not as the step opens.
  const [firstSaved] = useState(saved > 0);
  const [savedChanged, setSavedChanged] = useState(false);
  if (!savedChanged && saved > 0 !== firstSaved) setSavedChanged(true);

  return (
    <View>
      <View style={s.casaHead}>
        <View style={s.fill} accessibilityLiveRegion="polite">
          {saved > 0 ? (
            // A row: the figure rolls as the chips are ticked, and a rolling figure can't sit inside a Text.
            <Animated.View key="saved" entering={savedChanged ? SWAP_IN : undefined} exiting={savedChanged ? SWAP_OUT : undefined} style={s.savedRow} accessible accessibilityLabel={`${formatArs(saved)} menos en tu lista`}>
              <RollingNumber v="bodySm" weight="semibold" text={formatArs(saved)} />
              <T v="bodySm" tone="muted">
                menos en tu lista
              </T>
            </Animated.View>
          ) : (
            <Animated.View key="hint" entering={savedChanged ? SWAP_IN : undefined} exiting={savedChanged ? SWAP_OUT : undefined}>
              <T v="bodySm" tone="muted">
                Tildá lo que no hace falta comprar.
              </T>
            </Animated.View>
          )}
        </View>
        <Button
          variant="quiet"
          label="Tengo lo básico"
          style={{ marginRight: -12, paddingHorizontal: 12, minHeight: HIT }}
          onPress={haveBasics}
        />
      </View>
      <View accessibilityLabel="Lo que ya tenés" style={[s.wrap, { marginTop: 12 }]}>
        {staples.map((id) => {
          const on = lit(id);
          return <Chip key={id} label={shortIngredientName(id)} selected={on} onPress={() => toggle(id)} icon={on ? <Check size={16} strokeWidth={2.8} color={c.onCobalt} /> : undefined} />;
        })}
      </View>
      <T v="bodySm" tone="muted" style={s.marginTop24}>
        Sal, aceite, pimienta y especias no van a la lista: los damos por hechos.
      </T>
    </View>
  );
}

function isEligibleIng(id: string, d: Draft) {
  const ing = ingredientsById.get(id);
  if (!ing) return false;
  if (ing.allergens?.some((a) => d.avoidAllergens.includes(a))) return false;
  if (d.dislikedIngredients.includes(id)) return false;
  // Hide animal staples for diets that never use them.
  const p = baseProfile(d);
  return catalog.recipes.some((r) => isEligible(r, p) && r.ingredients.some((i) => i.ingredientId === id));
}

const useStyles = makeStyles(() => ({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  casaHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  fill: { flex: 1 },
  savedRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", columnGap: 4 },
  marginTop24: { marginTop: 24 },
}));
