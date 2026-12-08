// "Para qué es cada cosa": the week's meals; picking one highlights its ingredients in the list.

import { memo } from "react";
import { ScrollView, View } from "react-native";
import { DishPhoto, T, Tappable, tapHaptic } from "@/components/ui";
import { recipesById } from "@/lib/catalog";
import { MEAL_LABEL, planDate, weekdayShort } from "@/lib/derive";
import type { Plan } from "@/lib/types";
import { makeStyles, radius } from "@/theme";

export const WeekStrip = memo(function WeekStrip({ plan, focus, onFocus }: { plan: Plan; focus: string | null; onFocus: (id: string | null) => void }) {
  const s = useStyles();
  const meals = plan.meals.filter((m) => !m.fromLeftovers);
  if (!meals.length) return null;
  return (
    <View style={s.root}>
      <T v="title" accessibilityRole="header">
        Para qué es cada cosa
      </T>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.strip} contentContainerStyle={s.stripContent}>
        {meals.map((m) => {
          const r = recipesById.get(m.recipeId);
          if (!r) return null;
          const d = planDate(plan, m.day);
          const on = focus === r.id;
          const when = `${weekdayShort(d)} ${d.getDate()} · ${MEAL_LABEL[m.meal]}`;
          return (
            <Tappable
              key={`${m.day}-${m.meal}`}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${when}: ${r.name}`}
              accessibilityHint={on ? "Muestra toda la lista" : "Resalta sus ingredientes en la lista"}
              onPress={() => {
                tapHaptic();
                onFocus(on ? null : r.id);
              }}
              style={[s.meal, on && s.mealOn]}
            >
              <DishPhoto recipe={r} decorative thumb style={s.mealPhoto} />
              <View style={s.mealText}>
                <T v="caps" tone="faint" numberOfLines={1}>
                  {when}
                </T>
                <T v="bodySm" weight="semibold" numberOfLines={1} style={s.mealName}>
                  {r.name}
                </T>
              </View>
            </Tappable>
          );
        })}
      </ScrollView>
    </View>
  );
});

const useStyles = makeStyles((c) => ({
  root: { marginTop: 24 },
  strip: { marginTop: 10, marginHorizontal: -20 },
  stripContent: { paddingHorizontal: 20, gap: 8 },
  meal: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingLeft: 6, paddingRight: 14, paddingVertical: 6, borderRadius: radius.md, borderWidth: 1.5, borderColor: c.line, backgroundColor: c.enamelRaised },
  mealOn: { borderColor: c.ink, backgroundColor: c.enamelSunken },
  mealPhoto: { width: 40, height: 40, borderRadius: 10 },
  mealText: { maxWidth: 148 },
  mealName: { marginTop: 2 },
}));
