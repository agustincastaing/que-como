// Opening links outside the app's screens, with the fallbacks every caller wanted.

import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";

interface InAppOptions {
  /** Tints the in-app browser's controls and gives it a "Cerrar" button. */
  tint?: string;
  /** When the in-app browser can't open, hand the link to the system. */
  system?: boolean;
  /** Nothing could open it. */
  onFail?: () => void;
}

/** The in-app browser over the current screen (the screen and its state stay where they are). Never throws. */
export async function openInApp(url: string, { tint, system = false, onFail }: InAppOptions = {}): Promise<void> {
  try {
    await WebBrowser.openBrowserAsync(url, tint ? { dismissButtonStyle: "close", controlsColor: tint } : undefined);
    return;
  } catch {}
  if (system) {
    try {
      await Linking.openURL(url);
      return;
    } catch {}
  }
  if (onFail) onFail();
  else if (__DEV__) console.warn(`[que-como] no pudimos abrir ${url}`);
}

/**
 * How `openInSystem` opened a link. "inApp": the in-app browser showed it and
 * has already been closed (iOS resolves on dismiss); the app never went to the
 * background. Android's Custom Tab resolves "opened" right away and covers the
 * app, which goes to the background just as with the system, so it reads as "system".
 */
export type OpenedIn = "system" | "inApp";

/** The system first (the store's app, else Safari, where the person's session lives), the in-app browser if it can't. Never throws; null when nothing opened it. */
export async function openInSystem(url: string, { onFail }: Pick<InAppOptions, "onFail"> = {}): Promise<OpenedIn | null> {
  try {
    await Linking.openURL(url);
    return "system";
  } catch {}
  try {
    const r = await WebBrowser.openBrowserAsync(url, { dismissButtonStyle: "close" });
    return (r.type as string) === "opened" ? "system" : "inApp";
  } catch {
    onFail?.();
    return null;
  }
}
