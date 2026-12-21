// A supermarket whose cart the app fills from inside its own site, in a WebView (features/cart/store-cart.tsx):
// what that screen needs to know about it. Coto (coto.ts) and Cencosud's chains (cencosud.ts) are the two kinds.

import { isRecord } from "../guards";
import type { StoreId } from "../types";

/** What goes into the store's cart, from a resolved line. */
export interface StoreCartItem {
  skuId: string;
  productId: string;
  /** VTEX seller (Cencosud). */
  sellerId?: string | null;
  /** Cart units (packs, or weight steps for weighables: 250 g at Coto). */
  qty: number;
  name: string;
  weighable?: boolean;
  cartUnitSize?: number;
}

export interface StoreSite {
  id: StoreId;
  /** "Coto", "Jumbo". */
  short: string;
  home: string;
  /** The store's site, for the address bar before the first page. */
  host: string;
  /** Loading the cart needs the person's account; otherwise the store only asks for it to pay. */
  needsLogin: boolean;
  /** For a store that asks for the account only to pay: how to pay, after the list is in («abrí el carrito y tocá …»). */
  payHint?: string;
  /** Loading the same list twice adds it twice; otherwise it only sets the amounts again. */
  repeatAdds: boolean;
  /** An https page on the store's own hosts: the only place our scripts run and messages come from. */
  isOwn: (url: string | undefined) => boolean;
  navigation: (req: SiteNavRequest) => SiteNavDecision;
  /**
   * The script that loads `items`, reporting with CartMessages tagged `runId`. `before`: what we loaded last time, in
   * cart units per sku, for a store where the new list can replace it.
   */
  load: (items: StoreCartItem[], runId: string, before: Record<string, number>) => string;
  /** The script that tells whether the person is logged in, when loading needs it. */
  probe?: (runId: string) => string;
  /** Run once the cart is loaded, so the page shows it. */
  afterLoad: string;
  /** «Ver el carrito». */
  showCart: string;
}

export function hostOf(url: string | undefined, protocol = "https:"): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === protocol && !u.username && !u.password && !u.port ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * What the store's WebView does with a navigation (react-native-webview's
 * onShouldStartLoadWithRequest, plus onOpenWindow as a popup):
 * - "load": let the WebView load it. The store's own pages (`hosts`) and http(s)/about: iframes such as
 *   reCAPTCHA. Any other host never takes the top frame without a tap: a third-party
 *   script on the store's site (an ad, a tag manager) could otherwise redirect the trusted-looking screen to a
 *   lookalike login. For a popup, "load" means: open it in this same WebView, where the session lives;
 * - "browser": a tapped link off the store, or a popup off it, opened in the in-app browser (the cart page stays put);
 * - "system": tel:, mailto:, WhatsApp, App Store, only when the person tapped it in the page;
 * - "block": everything else (plain http top frames, schemes from iframes or without a tap, data:, javascript:…).
 */
export type SiteNavDecision = "load" | "browser" | "system" | "block";

export interface SiteNavRequest {
  url: string;
  isTopFrame?: boolean;
  navigationType?: string;
  popup?: boolean;
}

const SYSTEM_SCHEMES = /^(tel|mailto|sms|whatsapp|itms-apps|itms-appss|itms):/i;

export function siteNavigation(req: SiteNavRequest, hosts: readonly string[]): SiteNavDecision {
  const { url } = req;
  const click = req.navigationType === "click";
  const host = hostOf(url);
  const own = !!host && hosts.includes(host);
  // A popup (target=_blank, window.open): the store's own stay in the WebView (the in-app browser
  // has its own cookie jar, without the session); anything else goes to the browser.
  if (req.popup) return own ? "load" : host ? "browser" : "block";
  // iOS sends sub-frame loads here too (isTopFrame false): ads, tags, the reCAPTCHA iframe.
  if (req.isTopFrame === false) return /^(https?:\/\/|about:(blank|srcdoc)$)/i.test(url) ? "load" : "block";
  if (/^about:blank$/i.test(url)) return "load";
  if (own) return "load";
  if (host) return click ? "browser" : "block";
  if (SYSTEM_SCHEMES.test(url)) return click ? "system" : "block";
  return "block";
}

/** Messages the injected scripts send back through window.ReactNativeWebView.postMessage. */
export type CartMessage =
  | { qc: string; type: "session"; loggedIn: boolean | null }
  /** `done` items tried so far in this run: `added` went in, `failed` didn't. */
  | { qc: string; type: "progress"; done: number; total: number; added: number; failed: string[] }
  /** The store asked to log in at item `at` (0-based); items before it were tried (added / failed). */
  | { qc: string; type: "login"; at: number; added: number; failed: string[] }
  | { qc: string; type: "wrong-host" }
  | { qc: string; type: "busy" }
  /** The store's cart didn't answer, or refused the whole load. */
  | { qc: string; type: "error" }
  /** `loaded`: what is in the cart because of us, in units per sku. `extra`: how many other products it holds. */
  | { qc: string; type: "done"; added: number; total: number; failed: string[]; loaded?: Record<string, number>; extra?: number };

/** No cart gets near this; a bigger count or list is not one of ours. */
const MAX_RUN_ITEMS = 500;
/** The scripts cut names to fit. */
export const MAX_NAME = 80;

const isCount = (n: unknown, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max;

function failedList(v: unknown, max: number): string[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  return v.every((s) => typeof s === "string" && s.length <= MAX_NAME) ? (v as string[]) : null;
}

function loadedAmounts(v: unknown, max: number): Record<string, number> | null {
  if (!isRecord(v)) return null;
  const rows = Object.entries(v);
  return rows.length <= max && rows.every(([sku, qty]) => sku.length <= MAX_NAME && isCount(qty, 100_000)) ? (v as Record<string, number>) : null;
}

/**
 * Parse a WebView message; null when it isn't one of ours, is from another
 * run, or doesn't add up. Page scripts on the store's site can see the run id and
 * post too, so every field is checked: counts are integers inside the run's
 * total (`runTotal`, the items we injected), `failed` is a short list of short
 * strings, and only the known fields are copied over.
 */
export function parseCartMessage(data: unknown, runId: string, runTotal?: number): CartMessage | null {
  let m: unknown;
  try {
    m = typeof data === "string" && data.length < 64_000 ? JSON.parse(data) : null;
  } catch {
    return null;
  }
  if (!isRecord(m) || m.qc !== runId || typeof m.type !== "string") return null;
  const qc = runId;
  const limit = runTotal ?? MAX_RUN_ITEMS;
  switch (m.type) {
    case "session":
      return m.loggedIn === true || m.loggedIn === false || m.loggedIn === null ? { qc, type: "session", loggedIn: m.loggedIn } : null;
    case "wrong-host":
    case "busy":
    case "error":
      return { qc, type: m.type };
    case "progress": {
      const { done, total, added } = m;
      if (!isCount(total, limit) || (runTotal !== undefined && total !== runTotal)) return null;
      if (!isCount(done, total) || done < 1 || !isCount(added, done)) return null;
      const failed = failedList(m.failed, done - added);
      return failed ? { qc, type: "progress", done, total, added, failed } : null;
    }
    case "done": {
      const { total, added } = m;
      if (!isCount(total, limit) || (runTotal !== undefined && total !== runTotal) || !isCount(added, total)) return null;
      const failed = failedList(m.failed, total - added);
      if (!failed) return null;
      const loaded = loadedAmounts(m.loaded, total);
      return { qc, type: "done", added, total, failed, ...(loaded && { loaded }), ...(isCount(m.extra, MAX_RUN_ITEMS) && { extra: m.extra }) };
    }
    case "login": {
      const { at, added } = m;
      if (!isCount(at, limit) || !isCount(added, at)) return null;
      const failed = failedList(m.failed, at - added);
      return failed ? { qc, type: "login", at, added, failed } : null;
    }
    default:
      return null;
  }
}
