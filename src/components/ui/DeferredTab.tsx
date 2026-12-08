import { useIsFocused } from "expo-router";
import { type ReactNode, useEffect, useState } from "react";
import { View } from "react-native";
import { useColors } from "@/theme";

/** After launch settles, hidden tabs mount in idle time so the first tap on them is instant. */
const IDLE_AFTER_MS = 1500;

/**
 * NativeTabs renders every tab's content at launch, hidden ones included. This
 * keeps a hidden tab empty until it is focused or the JS thread goes idle after
 * launch, so the first frame of Semana doesn't also pay for Compras and Vos.
 * Focusing it mounts it in the same render (no blank frame).
 */
export function DeferredTab({ children }: { children: ReactNode }) {
  const c = useColors();
  const focused = useIsFocused();
  const [mounted, setMounted] = useState(focused);
  if (focused && !mounted) setMounted(true);

  useEffect(() => {
    if (mounted) return;
    let idle: number | undefined;
    const t = setTimeout(() => {
      idle = requestIdleCallback(() => setMounted(true), { timeout: 2000 });
    }, IDLE_AFTER_MS);
    return () => {
      clearTimeout(t);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [mounted]);

  return mounted ? children : <View style={{ flex: 1, backgroundColor: c.enamel }} />;
}
