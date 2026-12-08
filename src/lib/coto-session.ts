// Whether the Coto WebView keeps its login across launches. It does by default
// (WebKit's persistent data store), which JS can't clear. After "Borrar mis
// datos" the screen switches to a private (incognito) store for good, so the
// next person never lands in the previous person's Coto account. The old
// cookies stay on disk, out of the app's reach, until a native module can
// clear them (see TODO(coto-logout) in wipe.ts).

import AsyncStorage from "@react-native-async-storage/async-storage";
import { STORAGE_KEYS } from "./storage";

const KEY = STORAGE_KEYS.cotoPrivate;
let cached: boolean | null = null;

/** True when the Coto WebView must not use the persistent login (data was wiped on this phone). */
export async function cotoPrivate(): Promise<boolean> {
  if (cached !== null) return cached;
  try {
    cached = (await AsyncStorage.getItem(KEY)) === "1";
  } catch (e) {
    console.warn("[coto] no pudimos leer el modo privado", e);
    // Unknown: private is the safe side (at worst, log in again).
    return true;
  }
  return cached;
}

/** From now on, Coto opens without the saved login. */
export async function markCotoPrivate(): Promise<void> {
  // Before the write: if it fails, the caller hears about it and this session still opens Coto without the login.
  cached = true;
  await AsyncStorage.setItem(KEY, "1");
}
