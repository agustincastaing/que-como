// Theme access for every screen. Colors follow the OS appearance, overridable
// from Vos › Apariencia (persisted, applied with Appearance.setColorScheme so
// native chrome — tab bar, sheets, alerts — follows too).

import AsyncStorage from "@react-native-async-storage/async-storage";
import { useMemo } from "react";
import { Appearance, StyleSheet, useColorScheme } from "react-native";
import { STORAGE_KEYS } from "@/lib/storage";
import { dark, light, type Palette } from "./tokens";

export * from "./motion";
export * from "./tokens";

export type AppearancePref = "system" | "light" | "dark";
const KEY = STORAGE_KEYS.theme;
let current: AppearancePref = "system";

/** The saved preference, synchronously (the root layout loads it before first render). */
export const getAppearance = () => current;

export async function loadAppearance(): Promise<AppearancePref> {
  try {
    const v = await AsyncStorage.getItem(KEY);
    const pref: AppearancePref = v === "light" || v === "dark" ? v : "system";
    current = pref;
    Appearance.setColorScheme(pref === "system" ? "unspecified" : pref);
    return pref;
  } catch {
    return "system";
  }
}

export async function setAppearance(pref: AppearancePref) {
  current = pref;
  Appearance.setColorScheme(pref === "system" ? "unspecified" : pref);
  try {
    if (pref === "system") await AsyncStorage.removeItem(KEY);
    else await AsyncStorage.setItem(KEY, pref);
  } catch {}
}

export function useScheme(): "light" | "dark" {
  return useColorScheme() === "dark" ? "dark" : "light";
}

/** The active palette. */
export function useColors(): Palette {
  return useScheme() === "dark" ? dark : light;
}

/**
 * Themed StyleSheet factory, declared at module scope:
 *   const useStyles = makeStyles((c) => ({ root: { backgroundColor: c.enamel } }));
 *   const s = useStyles();
 */
type Styles = Parameters<typeof StyleSheet.create>[0];

export function makeStyles<S extends Styles>(factory: (c: Palette) => S & Styles) {
  const cache = new Map<Palette, Readonly<S>>();
  return function useStyles(): Readonly<S> {
    const c = useColors();
    return useMemo(() => {
      let s = cache.get(c);
      if (!s) {
        s = StyleSheet.create(factory(c));
        cache.set(c, s);
      }
      return s;
    }, [c]);
  };
}
