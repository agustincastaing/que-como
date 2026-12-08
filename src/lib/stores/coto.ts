// Coto Digital: search runs on Constructor.io with the public browser key
// embedded in coto.com.ar. Prices come per sucursal in the same response.
// The cart is ATG behind login, so the handoff fills it from inside
// www.coto.com.ar with the person's own session: an in-app WebView on the
// phone (buildCotoInjection).
// See docs/DATA-SOURCES.md.

import { asArray, isRecord } from "../guards";
import { slugify } from "../text";
import type { SearchOptions, StoreProduct } from "./types";
import { getJson, idOf, isPrice, normalizeEach, parseContent, storeUrl, textOf, unitPriceFrom } from "./util";

const KEY = "key_r6xzz4IAoTWcipni";
export const COTO_DEFAULT_BRANCH = "200";
const COTO_HOST = "www.coto.com.ar";
const COTO_WEIGHT_STEP_KG = 0.25;

interface CotoResult {
  value: string;
  data: {
    id: string;
    sku_id: string;
    url: string;
    sku_display_name?: string;
    product_brand?: string;
    product_main_ean?: number;
    product_list_price: number;
    product_weighable?: number;
    product_unit_of_measure?: string;
    price?: { store: string; listPrice: number; formatPrice: number }[];
    store_availability?: string[];
    product_format?: string;
    discounts?: { discountText?: string; takingText?: string; discountPrice?: string }[];
    image_url?: string;
    product_large_image_url?: string;
    groups?: { display_name: string; path_list?: { display_name: string }[] }[];
  };
}

const FORMAT_UNIT: Record<string, "kg" | "l" | "un"> = { Kilo: "kg", Litro: "l", Unidad: "un" };

type CotoDiscount = { discountText?: string; takingText?: string; discountPrice?: string };

/** A single-unit offer never takes more than this share off the shelf price; a lower figure is a misread. */
const MAX_SINGLE_UNIT_DISCOUNT = 0.7;

/**
 * "$1699.07" from a promo that applies to a single unit; multi-buy promos (3x2, 2da al 50%) don't count.
 * The text has no thousands separator today. If it ever gets one ("$3.999"), it would read as 4 and
 * the product would cost $ 4 in the cart: a price that far below the shelf price is dropped instead.
 */
function parseDiscountPrice(discounts: CotoDiscount[], listPrice: number) {
  const single = discounts.find((d) => typeof d.discountPrice === "string" && !/llevando\s*[2-9]/i.test(d.takingText ?? "") && !/\dx\d|2da|2do|segund/i.test(d.discountText ?? ""));
  const n = single?.discountPrice ? Number(single.discountPrice.replace(/[^\d.]/g, "")) : NaN;
  if (!isPrice(n) || n < listPrice * (1 - MAX_SINGLE_UNIT_DISCOUNT)) return null;
  return Math.round(n * 100) / 100;
}

/** Promo text fields, kept only when they are strings. */
function cleanDiscounts(raw: unknown): CotoDiscount[] {
  return asArray(raw)
    .filter(isRecord)
    .map((x) => ({ discountText: textOf(x.discountText) ?? undefined, takingText: textOf(x.takingText) ?? undefined, discountPrice: textOf(x.discountPrice) ?? undefined }));
}

export async function searchCoto(query: string, opts: SearchOptions = {}): Promise<StoreProduct[]> {
  const branch = opts.branch ?? COTO_DEFAULT_BRANCH;
  const params = new URLSearchParams({
    key: KEY,
    // Constructor.io asks for the client id the key was issued for (Coto's web front end); `i` tells our traffic apart.
    c: "cio-fe-web-coto",
    i: "que-como",
    s: "1",
    section: "Products",
    num_results_per_page: String(opts.limit ?? 8),
    pre_filter_expression: JSON.stringify({ name: "store_availability", value: branch }),
  });
  const json = await getJson<unknown>(`https://ac.cnstrc.com/search/${encodeURIComponent(query)}?${params}`);
  return parseCotoSearch(json, branch);
}

/**
 * The products of a Constructor answer for one sucursal. A changed schema
 * throws (the store failing, not "no products"); a bad result is skipped and
 * the rest of the search survives.
 */
export function parseCotoSearch(json: unknown, branch = COTO_DEFAULT_BRANCH): StoreProduct[] {
  const results = isRecord(json) && isRecord(json.response) ? json.response.results : undefined;
  if (!Array.isArray(results)) throw new Error("coto: unexpected search response");
  return normalizeEach(results, (r) => normalizeCoto(r as CotoResult, branch));
}

function normalizeCoto(r: CotoResult, branch: string): StoreProduct | null {
  if (!isRecord(r) || !isRecord(r.data)) return null;
  const d = r.data;
  const bp = asArray(d.price).filter(isRecord).find((p) => p.store === branch) as NonNullable<CotoResult["data"]["price"]>[number] | undefined;
  // listPrice is the shelf price of the item; formatPrice is per kg / l / unit
  // of product_format (verified 2026-10-29: manteca 200 g listPrice 3649, formatPrice 18245).
  const price = isPrice(bp?.listPrice) ? bp.listPrice : isPrice(d.product_list_price) ? d.product_list_price : null;
  const productId = idOf(d.id);
  const skuId = idOf(d.sku_id);
  const name = textOf(d.sku_display_name) ?? textOf(r.value);
  if (price === null || !productId || !skuId || !name) return null;
  const discounts = cleanDiscounts(d.discounts);
  const promoPrice = parseDiscountPrice(discounts, price);
  const listPrice = price;
  const weighable = d.product_weighable === 1 || d.product_unit_of_measure === "KGS";
  // Weighables are priced per kg; we buy them in 250 g steps like a counter would
  // weigh them, instead of a whole kilo per line. ⚠️ Decimal kg in the ATG cart is unverified.
  const step = weighable ? COTO_WEIGHT_STEP_KG : 1;
  const content = weighable ? { amount: COTO_WEIGHT_STEP_KG * 1000, unit: "g" as const } : parseContent(name);
  const formatUnit = FORMAT_UNIT[textOf(d.product_format) ?? ""];
  const up =
    isPrice(bp?.formatPrice) && formatUnit
      ? { unitPrice: bp.formatPrice, unit: formatUnit }
      : weighable
        ? { unitPrice: price, unit: "kg" as const }
        : unitPriceFrom(price, content);
  const promo = discounts.length
    ? discounts.map((x) => [x.discountText, x.takingText].filter(Boolean).join(" ")).join(" · ") || null
    : null;
  const group = asArray(d.groups).filter(isRecord)[0] as NonNullable<CotoResult["data"]["groups"]>[number] | undefined;
  const path = asArray(group?.path_list).filter(isRecord).map((p) => textOf(p.display_name)).filter((n): n is string => !!n && n !== "Categorias");
  const aisle = path.length ? path.join(" › ") : textOf(group?.display_name);
  const availability = Array.isArray(d.store_availability) ? d.store_availability : null;
  const slugPath = textOf(d.url);
  return {
    store: "coto",
    productId,
    skuId,
    sellerId: null,
    ean: idOf(d.product_main_ean),
    name,
    brand: textOf(d.product_brand),
    // Single-unit promos ("Precio Oferta") lower the shelf price; multi-buy ones stay as a label.
    price: (promoPrice && promoPrice < price ? promoPrice : price) * step,
    listPrice: listPrice * step,
    ...up,
    cartUnitSize: step,
    weighable,
    content,
    promo,
    available: availability ? availability.includes(branch) : true,
    image: textOf(d.image_url) ?? textOf(d.product_large_image_url),
    url: (slugPath && storeUrl(`/productos/${slugify(name)}/${slugPath}`, COTO_HOST)) || COTO_HOME,
    aisle,
  };
}

/**
 * Coto serves every packshot at 500 px (/fotos/large/, ~36 KB) and at 150 px (/fotos/medium/,
 * ~7 KB; both checked 2026-11-01). The URL for an image drawn `px` pixels wide: the small one
 * when it's enough. Other stores' URLs pass through (VTEX ones are already sized, see vtexImage).
 */
export function cotoImage(url: string, px: number): string {
  return px <= 150 ? url.replace("/sitios/fotos/large/", "/sitios/fotos/medium/") : url;
}

// ---------------------------------------------------------------------------
// Filling the Coto cart. There is no anonymous cart and no deep link, and CORS
// keeps the session cookie (HttpOnly JSESSIONID) away from other origins, so
// the add-to-cart calls must run *on* www.coto.com.ar with the person logged in.
// The payload has the shape Coto's own site sends.
//
// ⚠️ UNVERIFIED with a real Coto account:
// the success response of addOrRemoveItemToOrderV2, decimal kg for weighables,
// the `cambiaSuc` flag and the /carrito route of the SPA all need a real test.

const COTO_ADD_PATH = "/rest/model/atg/actors/cCarritoActor/addOrRemoveItemToOrderV2";
export const COTO_CART_PATH = "/carrito";
export const COTO_HOME = "https://www.coto.com.ar/";

/**
 * Where the Coto WebView may navigate its top frame, and the only pages whose
 * messages we trust. The whole flow lives on www.coto.com.ar: the SPA, the
 * /carrito route and the ATG endpoints (login is a same-origin POST to
 * cProfileActor/login, behind a captcha). The
 * apex is listed because it may redirect to www. No SSO or payment host shows
 * up in the code or the research; if checkout leaves this list on a device,
 * add that host here.
 */
const COTO_HOSTS: readonly string[] = ["www.coto.com.ar", "coto.com.ar"];
/** Old domains that only 301 to www.coto.com.ar (verified 2026-10): fine to pass through, never trusted. */
const COTO_REDIRECT_HOSTS: readonly string[] = ["cotodigital.com.ar", "www.cotodigital.com.ar", "cotodigital3.com.ar", "www.cotodigital3.com.ar"];

function hostOf(url: string | undefined, protocol = "https:"): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === protocol && !u.username && !u.password && !u.port ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** True for an https page on Coto's own hosts: the only place our scripts run and messages come from. */
export function isCotoUrl(url: string | undefined): boolean {
  const host = hostOf(url);
  return !!host && COTO_HOSTS.includes(host);
}

/**
 * What the Coto WebView does with a navigation (react-native-webview's
 * onShouldStartLoadWithRequest, plus onOpenWindow as a popup):
 * - "load": let the WebView load it. Coto pages; http(s)/about: iframes such as reCAPTCHA; and the
 *   hosts in COTO_CHECKOUT_HOSTS. Any other host never takes the top frame without a tap: a third-party
 *   script on coto.com.ar (an ad, a tag manager) could otherwise redirect the trusted-looking screen to a
 *   lookalike login. For a popup, "load" means: open it in this same WebView, where the Coto session lives;
 * - "browser": a tapped link off Coto, or a popup off Coto, opened in the in-app browser (the cart page stays put);
 * - "system": tel:, mailto:, WhatsApp, App Store, only when the person tapped it in the page;
 * - "block": everything else (plain http top frames, schemes from iframes or without a tap, data:, javascript:…).
 */
export type CotoNavDecision = "load" | "browser" | "system" | "block";

const SYSTEM_SCHEMES = /^(tel|mailto|sms|whatsapp|itms-apps|itms-appss|itms):/i;

/**
 * Off-Coto hosts Coto's own checkout may move the top frame to without a tap (payment gateway,
 * 3-D Secure). Empty until a real checkout is watched on a device: add each host seen there.
 */
export const COTO_CHECKOUT_HOSTS: readonly string[] = [];

export function cotoNavigation(req: { url: string; isTopFrame?: boolean; navigationType?: string; popup?: boolean }): CotoNavDecision {
  const { url } = req;
  const click = req.navigationType === "click";
  const host = hostOf(url);
  const coto = !!host && (COTO_HOSTS.includes(host) || COTO_REDIRECT_HOSTS.includes(host));
  // A popup (target=_blank, window.open): Coto's own stay in the WebView (the in-app browser
  // has its own cookie jar, without the login); anything else goes to the browser.
  if (req.popup) return coto ? "load" : host ? "browser" : "block";
  // iOS sends sub-frame loads here too (isTopFrame false): ads, tags, the reCAPTCHA iframe.
  if (req.isTopFrame === false) return /^(https?:\/\/|about:(blank|srcdoc)$)/i.test(url) ? "load" : "block";
  if (/^about:blank$/i.test(url)) return "load";
  if (coto || (host && COTO_CHECKOUT_HOSTS.includes(host))) return "load";
  if (host) return click ? "browser" : "block";
  if (SYSTEM_SCHEMES.test(url)) return click ? "system" : "block";
  return "block";
}

/** What goes into Coto's cart, from a resolved line. */
export interface CotoCartItem {
  skuId: string;
  productId: string;
  /** Cart units (packs, or 250 g steps for weighables). */
  qty: number;
  name: string;
  weighable?: boolean;
  cartUnitSize?: number;
}

/** Compact [skuId, prodId, quantity, name] rows. Weighables travel as kg (0.75), packaged goods as units. */
function cotoPayload(items: CotoCartItem[]): [string, string, number, string][] {
  return items.map((i) => [
    i.skuId,
    i.productId,
    i.weighable ? Math.round(i.qty * (i.cartUnitSize ?? 1) * 100) / 100 : i.qty,
    i.name.slice(0, 40),
  ]);
}

/** Messages the injected scripts send back through window.ReactNativeWebView.postMessage. */
export type CotoMessage =
  | { qc: string; type: "session"; loggedIn: boolean | null }
  /** `done` items tried so far in this run: `added` went in, `failed` didn't. */
  | { qc: string; type: "progress"; done: number; total: number; added: number; failed: string[] }
  /** Coto asked to log in at item `at` (0-based); items before it were tried (added / failed). */
  | { qc: string; type: "login"; at: number; added: number; failed: string[] }
  | { qc: string; type: "wrong-host" }
  | { qc: string; type: "busy" }
  | { qc: string; type: "done"; added: number; total: number; failed: string[] };

/** No cart gets near this; a bigger count or list is not one of ours. */
const MAX_RUN_ITEMS = 500;
/** cotoPayload cuts names at 40 characters. */
const MAX_NAME = 80;

const isCount = (n: unknown, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max;

function failedList(v: unknown, max: number): string[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  return v.every((s) => typeof s === "string" && s.length <= MAX_NAME) ? (v as string[]) : null;
}

/**
 * Parse a WebView message; null when it isn't one of ours, is from another
 * run, or doesn't add up. Page scripts on coto.com.ar can see the run id and
 * post too, so every field is checked: counts are integers inside the run's
 * total (`runTotal`, the items we injected), `failed` is a short list of short
 * strings, and only the known fields are copied over.
 */
export function parseCotoMessage(data: unknown, runId: string, runTotal?: number): CotoMessage | null {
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
      return failed ? { qc, type: "done", added, total, failed } : null;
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

// Shared by both scripts: is this ATG answer a "log in first"? Anonymous calls
// answer {"codigoError":"2","error":{"messageCode":"USER_NOT_AUTHENTICATED",...}}
// (verified anonymously); a dead session may also come back as 401/403 or as a
// redirect to an HTML login page instead of JSON.
const AUTH_FN = `function qcAuth(r,j){if(r.status===401||r.status===403)return true;if(r.redirected&&/login|ingres|signin/i.test(r.url))return true;if(!j)return r.ok&&/text\\/html/i.test(r.headers.get('content-type')||'');if(!j.error&&!(j.codigoError&&String(j.codigoError)!=='0'))return false;var e=j.error||{};var t=String(e.messageCode||'')+' '+String(e.localizedMessage||'')+' '+String(j.mensajeError||'');return /NOT_AUTHENTICATED|logue|sesi[oó]n/i.test(t)}`;

// Coto's own app adds `pushSite` and `_dynSessConf` (ATG's session confirmation number) to every /rest/model
// call, and answers 409 "sesión no válida" without them (read from its bundle, main.c41cba….js, 2026-12-07).
// The number is the page's own: the site keeps it in web storage, else its endpoint hands it out. It is read
// as text (it doesn't fit a JS safe integer) and never leaves the page.
const CONF_FN = `async function qcConf(fresh){var re=/(-?\\d{6,})/,m=null;if(!fresh){try{m=re.exec(sessionStorage.getItem('_dynSessConf')||localStorage.getItem('_dynSessConf')||'')}catch(e){}}if(!m){try{var r=await fetch('/rest/model/atg/rest/SessionConfirmationActor/getSessionConfirmationNumber',{credentials:'include',headers:{Accept:'application/json'}});m=re.exec(await r.text())}catch(e){}}return m?m[1]:null}function qcUrl(p,c){return p+'?pushSite=CotoDigital'+(c?'&_dynSessConf='+encodeURIComponent(c):'')}`;

/**
 * Script for WebView.injectJavaScript, run in www.coto.com.ar's page context:
 * POSTs each item to Coto's add-to-cart endpoint with the page's own session
 * (credentials: 'include'), reports progress and the result to the app, and
 * stops at the first "not logged in" answer. Items an earlier run in this same page already tried
 * (one our watchdog gave up on that kept going) are counted as they went, never sent twice.
 * ⚠️ Unverified with a real account.
 */
export function buildCotoInjection(items: CotoCartItem[], runId: string): string {
  const data = JSON.stringify(cotoPayload(items));
  const id = JSON.stringify(runId);
  return `(function(){
var ID=${id};
function post(m){m.qc=ID;try{window.ReactNativeWebView.postMessage(JSON.stringify(m))}catch(e){}}
if(!/^(www\\.)?coto\\.com\\.ar$/.test(location.hostname)){post({type:'wrong-host'});return}
if(window.__qcRunning){post({type:'busy'});return}
window.__qcRunning=true;
${AUTH_FN}
${CONF_FN}
var it=${data};
var D=window.__qcTried||(window.__qcTried={});
(async function(){
var ok=0,bad=[];
try{
var C=await qcConf(false);
function add(s,p,q){return fetch(qcUrl('${COTO_ADD_PATH}',C),{method:'POST',credentials:'include',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({skuId:s,quantity:q,prodId:p,sucPickUp:null,cambiaSuc:'true'})})}
for(var i=0;i<it.length;i++){
var s=it[i][0],p=it[i][1],q=it[i][2],n=it[i][3],k=s+':'+q;
if(k in D){if(D[k])ok++;else bad.push(n);post({type:'progress',done:i+1,total:it.length,added:ok,failed:bad.slice()});continue}
try{
var r=await add(s,p,q);
if(r.status===409){C=await qcConf(true);r=await add(s,p,q)}
var j=null;try{j=await r.clone().json()}catch(e){}
if(qcAuth(r,j)){post({type:'login',at:i,added:ok,failed:bad});return}
if(!r.ok||(j&&j.codigoError&&String(j.codigoError)!=='0')){bad.push(n);D[k]=0}else{ok++;D[k]=1}
}catch(e){bad.push(n);D[k]=0}
post({type:'progress',done:i+1,total:it.length,added:ok,failed:bad.slice()});
}
post({type:'done',added:ok,total:it.length,failed:bad});
}finally{window.__qcRunning=false}
})();
})();true;`;
}

/**
 * Best-effort "is the person logged in?" for a hint before loading: reads the
 * cart (anonymous calls answer USER_NOT_AUTHENTICATED). null = couldn't tell.
 */
export function buildCotoSessionProbe(runId: string): string {
  const id = JSON.stringify(runId);
  return `(function(){
var ID=${id};
function post(m){m.qc=ID;try{window.ReactNativeWebView.postMessage(JSON.stringify(m))}catch(e){}}
if(!/^(www\\.)?coto\\.com\\.ar$/.test(location.hostname))return;
${AUTH_FN}
${CONF_FN}
qcConf(false).then(function(c){return fetch(qcUrl('/rest/model/atg/actors/cCarritoActor/getCarrito',c),{credentials:'include',headers:{Accept:'application/json'}}).then(function(r){return r.clone().json().catch(function(){return null}).then(function(j){post({type:'session',loggedIn:r.status===409?null:qcAuth(r,j)?false:(r.ok&&j?true:null)})})})}).catch(function(){post({type:'session',loggedIn:null})});
})();true;`;
}
