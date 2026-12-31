import { NativeTabs } from "expo-router/native-tabs";
import { tapHaptic } from "@/components/ui/haptics";
import { font, useColors } from "@/theme";

/**
 * Semana · Recetas · Compras · Vos as the platform's own tab bar (UITabBar / Material bottom navigation).
 * No badge on Compras: it counted estimated lines (21 here, 22 in the list) and iOS draws it as a red
 * "unread" mark, which read as something urgent left undone. The list's size is in Compras itself.
 */
export default function TabsLayout() {
  const c = useColors();
  return (
    <NativeTabs
      backgroundColor={c.enamelRaised}
      iconColor={{ default: c.inkFaint, selected: c.ink }}
      labelStyle={{ default: { color: c.inkFaint, fontFamily: font.semibold }, selected: { color: c.ink, fontFamily: font.semibold } }}
      indicatorColor={c.enamelSunken}
      screenListeners={tabHapticListeners}
    >
      <NativeTabs.Trigger name="semana">
        <NativeTabs.Trigger.Label>Semana</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "calendar", selected: "calendar" }} md="calendar_month" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="recetas">
        <NativeTabs.Trigger.Label>Recetas</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "book", selected: "book.fill" }} md="menu_book" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="compras">
        <NativeTabs.Trigger.Label>Compras</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "cart", selected: "cart.fill" }} md="shopping_cart" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="vos">
        <NativeTabs.Trigger.Label>Vos</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "person", selected: "person.fill" }} md="person" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

/**
 * One tick when a finger changes tab. NativeTabs emits `tabPress` only for a selection made on the
 * tab bar itself, before it navigates: never on mount, on coming back from background, or for a
 * `router.push("/compras")` from a control that already ticked. A tap on the tab already open
 * (focused when the event arrives) or on a disabled one changes nothing, so it stays silent.
 */
export function tabHapticListeners({ navigation }: { navigation: { isFocused: () => boolean } }) {
  return {
    tabPress: (e: { data?: { isPrevented?: boolean } }) => {
      if (e.data?.isPrevented || navigation.isFocused()) return;
      tapHaptic();
    },
  };
}
