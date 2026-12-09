// "Ajustar el plan": jump to one onboarding step in edit mode, or rebuild the week.

import { router } from "expo-router";
import { Alert } from "react-native";
import { Row, Sheet, useOncePerOpen } from "@/components/ui";
import { CalendarDays, RefreshCw, Store, CookingPot, Wallet } from "@/components/ui/icons";
import { useColors } from "@/theme";
import { getState } from "@/lib/app-state";
import { featuredMeal, weekSummary } from "@/lib/derive";
import type { Plan, Profile } from "@/lib/types";
import { afterSheet, planNextWeek, regenerateWeek } from "./actions";

interface Props {
  open: boolean;
  onClose: () => void;
  profile: Profile;
  plan: Plan;
  storeName: string;
}

export function AdjustSheet({ open, onClose, profile, plan, storeName }: Props) {
  const week = weekSummary(profile, storeName);
  const c = useColors();
  const rows = [
    { ...week.presupuesto, Icon: Wallet },
    { ...week.dias, Icon: CalendarDays },
    { ...week.comidas, Icon: CookingPot },
    { ...week.super, Icon: Store },
  ];

  // The sheet is still sliding away for a moment: one action per opening, and screens
  // pushed or weeks rebuilt wait for it so neither animation plays behind the other.
  const take = useOncePerOpen(open);

  const go = (href: string) => {
    if (!take()) return;
    onClose();
    afterSheet(() => router.push(href));
  };

  const confirmRebuild = () => {
    const current = getState().plan ?? plan;
    // Nothing left to cook: "rearmar" plans the week that comes.
    Alert.alert(featuredMeal(current) ? "Buscamos otros platos para lo que queda de la semana. Alguno puede repetirse. ¿Seguimos?" : "Armamos una semana nueva. ¿Seguimos?", "Respetamos lo mismo: presupuesto, restricciones y lo que no comen.", [
      { text: "No, dejarla", style: "cancel" },
      {
        text: "Sí, rearmar",
        style: "destructive",
        onPress: () => {
          if (!take()) return;
          onClose();
          // Rebuilding a week that's over starts a new one.
          afterSheet(() => (featuredMeal(current) ? regenerateWeek(profile, current) : planNextWeek(profile)));
        },
      },
    ]);
  };

  return (
    <Sheet open={open} onClose={onClose} title="Ajustar el plan">
      {rows.map((r, i) => (
        <Row key={r.href} icon={<r.Icon size={20} color={c.inkMuted} />} label={r.label} value={r.value} first={i === 0} hint="Abre ese paso para cambiarlo" onPress={() => go(r.href)} />
      ))}
      <Row icon={<RefreshCw size={20} color={c.inkMuted} />} label="Rearmar toda la semana" onPress={confirmRebuild} />
    </Sheet>
  );
}
