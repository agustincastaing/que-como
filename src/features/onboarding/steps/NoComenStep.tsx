// 6 · Qué no comen.

import { Ban, Search, TriangleAlert } from "@/components/ui/icons";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated from "react-native-reanimated";
import { Chip, clear, T, tapHaptic, Tappable, TextField } from "@/components/ui";
import { catalog, ingredients } from "@/lib/catalog";
import { PROTEIN_LABEL, plural, shortIngredientName } from "@/lib/derive";
import { eligibleRecipes } from "@/lib/planner";
import { fold } from "@/lib/text";
import type { Diet, Protein } from "@/lib/types";
import { HIT, makeStyles, radius, useColors } from "@/theme";
import { baseProfile, bothMeals } from "../draft";
import { fadeIn, type StepProps } from "./shared";

const MEATS: Protein[] = ["vacuna", "pollo", "cerdo", "pescado", "mariscos"];
const PROTEIN_CHIPS: Protein[] = ["vacuna", "pollo", "cerdo", "pescado", "huevo", "tofu"];
const COMMON_DISLIKES = ["cebolla", "morron-rojo", "berenjena", "champinones", "brocoli", "palta", "espinaca", "ricota"];

function proteinAllowed(p: Protein, diet: Diet) {
  if (diet === "vegetariano") return !MEATS.includes(p);
  if (diet === "vegano") return !MEATS.includes(p) && p !== "huevo" && p !== "lacteos";
  if (diet === "pescetariano") return !["vacuna", "pollo", "cerdo"].includes(p);
  return true;
}

export function NoComenStep({ d, set, reveal }: StepProps) {
  const s = useStyles();
  const c = useColors();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const base = baseProfile(d);
  const pool = eligibleRecipes({ ...base, dislikedProteins: [], dislikedIngredients: [] }, catalog);
  const remaining = eligibleRecipes(base, catalog).length;
  const cookedSlots = d.days * d.meals.length - (bothMeals(d) && d.leftovers ? d.days - 1 : 0);

  const usage = (ingId: string) => pool.filter((r) => r.ingredients.some((i) => i.ingredientId === ingId)).length;
  const proteinUsage = (p: Protein) => pool.filter((r) => r.protein === p).length;

  const proteins = PROTEIN_CHIPS.filter((p) => proteinAllowed(p, d.diet) && proteinUsage(p) > 0);
  const custom = d.dislikedIngredients.filter((id) => !COMMON_DISLIKES.includes(id));
  const common = [...COMMON_DISLIKES.filter((id) => usage(id) > 0 || d.dislikedIngredients.includes(id)), ...custom];

  const q = fold(query.trim());
  const results = q.length < 2 ? [] : ingredients.filter((i) => !common.includes(i.id) && fold(i.name).includes(q)).slice(0, 6);

  // The field and its results open under the chips: bring them above the keyboard.
  useEffect(() => {
    if (searching) reveal?.();
  }, [searching, results.length, reveal]);

  const toggleIng = (id: string) =>
    set({ dislikedIngredients: d.dislikedIngredients.includes(id) ? d.dislikedIngredients.filter((x) => x !== id) : [...d.dislikedIngredients, id] });
  const toggleProt = (p: Protein) =>
    set({ dislikedProteins: d.dislikedProteins.includes(p) ? d.dislikedProteins.filter((x) => x !== p) : [...d.dislikedProteins, p] });

  // Picked here means "off the plate": the crossed circle says so where a check would say "yes".
  const out = <Ban size={16} strokeWidth={2.4} color={c.onCobalt} />;

  return (
    <View>
      <View accessibilityLabel="Lo que no quieren en el plato" style={s.wrap}>
        {proteins.map((p) => (
          <Chip key={p} label={PROTEIN_LABEL[p]} selected={d.dislikedProteins.includes(p)} icon={d.dislikedProteins.includes(p) ? out : undefined} onPress={() => toggleProt(p)} />
        ))}
        {common.map((id) => (
          <Chip key={id} label={shortIngredientName(id)} selected={d.dislikedIngredients.includes(id)} icon={d.dislikedIngredients.includes(id) ? out : undefined} onPress={() => toggleIng(id)} />
        ))}
        {!searching && (
          <Tappable
            accessibilityRole="button"
            accessibilityLabel="Otro ingrediente"
            onPress={() => {
              tapHaptic();
              setSearching(true);
            }}
            style={s.otherChip}
            feedback={{ bg: [clear(c.enamelSunken), c.enamelSunken] }}
          >
            <Search size={16} color={c.inkMuted} />
            <T v="bodySm" weight="semibold" tone="muted">
              Otro
            </T>
          </Tappable>
        )}
      </View>

      {searching && (
        <Animated.View entering={fadeIn} style={s.marginTop20}>
          <TextField
            outlined
            icon={<Search size={18} color={c.inkFaint} />}
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar un ingrediente"
            accessibilityLabel="Buscar otro ingrediente"
          />
          {query.trim().length >= 2 && (
            <View style={s.marginTop4}>
              {results.length ? (
                results.map((i, n) => {
                  const used = usage(i.id);
                  return (
                    <Tappable
                      key={i.id}
                      accessibilityRole="button"
                      onPress={() => {
                        tapHaptic();
                        toggleIng(i.id);
                        setQuery("");
                        setSearching(false);
                      }}
                      style={[s.result, n > 0 && s.resultLine]}
                    >
                      <T weight="semibold" style={s.fill}>
                        {i.name}
                      </T>
                      <T v="meta" tone="muted">
                        {used ? `En ${plural(used, "receta", "recetas")}` : "No está en ninguna receta"}
                      </T>
                    </Tappable>
                  );
                })
              ) : (
                <T v="bodySm" tone="muted" style={s.paddingVertical12}>
                  No lo tenemos en ninguna receta, no hace falta sacarlo.
                </T>
              )}
            </View>
          )}
        </Animated.View>
      )}

      {remaining < cookedSlots && (
        <Animated.View entering={fadeIn} style={s.warnRow} accessibilityLiveRegion="polite">
          <TriangleAlert size={18} color={c.yemaInk} style={s.marginTop2} />
          <T v="bodySm" tone="yema" style={s.fill}>
            {remaining === 0
              ? "Así no nos queda ninguna receta. Sacá algo para poder armar la semana."
              : `Quedan ${plural(remaining, "receta", "recetas")} para ${cookedSlots} comidas, así que algunas se van a repetir.`}
          </T>
        </Animated.View>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  otherChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: HIT,
    paddingHorizontal: 16,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: c.lineStrong,
  },
  result: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 8 },
  resultLine: { borderTopWidth: 1, borderTopColor: c.line },
  warnRow: { flexDirection: "row", gap: 8, marginTop: 24 },
  marginTop20: { marginTop: 20 },
  marginTop4: { marginTop: 4 },
  fill: { flex: 1 },
  paddingVertical12: { paddingVertical: 12 },
  marginTop2: { marginTop: 2 },
}));
