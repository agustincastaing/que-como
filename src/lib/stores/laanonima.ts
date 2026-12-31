// La Anónima (laanonima.com.ar): its own platform, not VTEX. Found 2026-12-21:
// - Search: the site's own results page, www.laanonima.com.ar/buscar/<term> (HTML, ~1 MB, ~80 KB gzipped; a term
//   that names a category redirects to that category's page). Each product carries its data in the attributes of its
//   «Agregar al Carrito» button. There is no JSON search.
// - Prices and stock are per branch: the page reads the branch from the `Id-Sucursal-Super` cookie. The branch for a
//   postal code comes from api.laanonima.com.ar/sucursal/<cp>, the call the site makes when someone types theirs.
//   The supermarket sells online only in some cities (Patagonia and the south of Buenos Aires province); without a
//   branch the page shows its default prices, the ones anyone sees before choosing.
// - Cart: anonymous, on www (cookie `cart-token-super`); `PUT /carrito/super/articulo/<codAnonima>` sets an amount.
//   There is no cart link, so the list is loaded from inside the site, like Cencosud's (stores/site.ts). The account
//   is only asked for to pay.
// See docs/DATA-SOURCES.md.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { forget, persist, STORAGE_KEYS } from "../storage";
import type { SearchOptions, StoreProduct } from "./types";
import { hostOf, MAX_NAME, siteNavigation, type StoreCartItem, type StoreSite } from "./site";
import { getJson, getPage, HttpError, idOf, isPrice, MAX_WAIT_MS, parseContent, round2, StoreWait, storeUrl, textOf, TtlCache, unitPriceFrom } from "./util";
import { isRecord } from "../guards";

export const LA_ANONIMA_HOST = "www.laanonima.com.ar";
const API_HOST = "api.laanonima.com.ar";
const HOME = `https://${LA_ANONIMA_HOST}/`;
/** A search goes through one redirect at most today (term → category page). */
const MAX_REDIRECTS = 3;

// ---------------------------------------------------------------------------
// Branch

export interface LaAnonimaBranch {
  /** `Id-Sucursal-Super`. */
  id: string;
  /** "Bariloche Centro". */
  name: string;
}

const branchCache = new TtlCache<LaAnonimaBranch | null>(24 * 3600_000);
/** A failed lookup is asked again after a few minutes; until then every search for that postal code fails fast. */
const branchFailed = new TtlCache<Error>(5 * 60_000);
const branchInflight = new Map<string, Promise<LaAnonimaBranch | null>>();

/** The branch the site picks for a postal code: its first that isn't electronics-only. Null when the answer has none. */
export function parseBranch(json: unknown): LaAnonimaBranch | null {
  if (!isRecord(json) || !isRecord(json.super) || json.super.haySucursalSuper !== true || !Array.isArray(json.super.sucursales)) return null;
  const all = json.super.sucursales.filter(isRecord);
  const pick = all.find((s) => s.soloInformatica !== true) ?? all[0];
  const id = idOf(pick?.idSucursal);
  if (!id || !/^\d{1,6}$/.test(id)) return null;
  return { id, name: textOf(pick?.descLocalidad) ?? "" };
}

/**
 * The supermarket branch for a postal code; null when La Anónima doesn't sell online there. Throws when the
 * lookup fails: a search priced at the default branch would be cached for hours (stores/index.ts) as if it
 * were the person's, so it fails instead, and the cart asks again soon (cart-client.ts).
 */
export async function laAnonimaBranch(postalCode: string): Promise<LaAnonimaBranch | null> {
  const cached = branchCache.get(postalCode);
  if (cached !== undefined) return cached;
  const failed = branchFailed.get(postalCode);
  if (failed) throw failed;
  // A cart's first searches (6 at a time) and the screens ask at once: one request for all of them.
  const pending = branchInflight.get(postalCode);
  if (pending) return pending;
  const lookup = (async () => {
    try {
      const branch = parseBranch(await getJson(`https://${API_HOST}/sucursal/${encodeURIComponent(postalCode)}`));
      branchCache.set(postalCode, branch);
      return branch;
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      branchFailed.set(postalCode, error);
      throw error;
    } finally {
      branchInflight.delete(postalCode);
    }
  })();
  branchInflight.set(postalCode, lookup);
  return lookup;
}

// ---------------------------------------------------------------------------
// Search

/**
 * La Anónima turns away an address that asks for more than ~30 pages in a few minutes, for half an hour or more:
 * a 200 whose whole body is «&nbsp;», or a 403 (found 2026-12). Requests it blocks may keep the block going, so this
 * phone asks for at most PAGES_MAX pages per window and, once blocked, for none until the pause ends: then a single
 * search goes, and the rest only once it is answered. All of it is saved: closing the app doesn't start it over.
 */
const PAGES_MAX = 25;
/** Of those, the most a search on the side may use («Cambiar», one typed by hand): the list keeps the rest. */
const SIDE_MAX = 8;
const WINDOW_MS = 10 * 60_000;
/** The first block in a row, the second, the third on. */
const PAUSES_MS = [30 * 60_000, 60 * 60_000, MAX_WAIT_MS];
/** Its CDN keeps a blocked answer this long for that search: asked again before, it would only be the copy. */
const COPY_MS = 30 * 60_000;

/** `asked`: when each page of the last window was asked for (`side`: on the side). `until`: end of the pause. `blocks`: how many in a row. */
const noLimit = () => ({ until: 0, blocks: 0, asked: [] as number[], side: [] as number[] });
let limit = noLimit();
let loading: Promise<void> | null = null;
/** After a pause, the one search on its way: the rest wait for it. */
let probe: Promise<void> | null = null;
/** Searches that came back blocked, until when their copy lasts. */
const copies = new Map<string, number>();

/** Forget the pause and the pages asked for («Borrar todo», tests). */
export function resetLaAnonimaLimit() {
  limit = noLimit();
  loading = Promise.resolve();
  probe = null;
  copies.clear();
}

/** «Probá de nuevo» during a pause: it ends now, and as after any pause a single search goes first. */
export function endLaAnonimaPause() {
  if (!limit.blocks) return;
  limit.until = 0;
  saveLimit();
}

/** The saved limit, read once, before the first search. Never throws. */
function loadLimit(): Promise<void> {
  return (loading ??= (async () => {
    // A wipe meanwhile replaces `limit`: what was saved before it doesn't come back.
    const into = limit;
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEYS.laAnonimaLimit);
      if (!raw) return;
      const saved: unknown = JSON.parse(raw);
      const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
      if (!isRecord(saved) || !isTime(saved.until) || !Array.isArray(saved.asked)) throw new Error("invalid");
      into.until = saved.until;
      into.asked = saved.asked.filter(isTime);
      into.side = Array.isArray(saved.side) ? saved.side.filter(isTime) : [];
      into.blocks = isTime(saved.blocks) ? Math.max(0, Math.floor(saved.blocks)) : 0;
    } catch {
      forget(STORAGE_KEYS.laAnonimaLimit);
    }
  })());
}

const saveLimit = () => persist(STORAGE_KEYS.laAnonimaLimit, JSON.stringify(limit));

/** Throws a StoreWait when no page may be asked for now. */
function checkLimit(side = false) {
  const now = Date.now();
  // The clock was set back, or a damaged save: a pause longer than any of ours is ignored, and pages dated ahead count
  // from now (saved so: a relaunch must not renew them).
  if (limit.until > now + MAX_WAIT_MS || [...limit.asked, ...limit.side].some((t) => t > now)) {
    if (limit.until > now + MAX_WAIT_MS) limit.until = 0;
    limit.asked = limit.asked.map((t) => Math.min(t, now));
    limit.side = limit.side.map((t) => Math.min(t, now));
    saveLimit();
  }
  if (limit.until > now) throw new StoreWait(limit.until, true);
  const recent = (t: number) => now - t < WINDOW_MS;
  limit.asked = limit.asked.filter(recent);
  limit.side = limit.side.filter(recent);
  // Until the whole window is free, not just one place: the lines that wait are then asked together.
  if (limit.asked.length >= PAGES_MAX) throw new StoreWait(Math.max(...limit.asked) + WINDOW_MS);
  if (side && limit.side.length >= SIDE_MAX) throw new StoreWait(Math.max(...limit.side) + WINDOW_MS);
}

function blocked(term: string): StoreWait {
  const now = Date.now();
  copies.set(term, now + COPY_MS);
  // The others that were on their way are the same block, not another one in a row.
  if (limit.until <= now) {
    limit.until = now + PAUSES_MS[Math.min(limit.blocks, PAUSES_MS.length - 1)];
    limit.blocks++;
    saveLimit();
  }
  return new StoreWait(limit.until, true, true);
}

/**
 * Without a postal code, the site's default prices (what anyone sees before choosing a branch). With one La Anónima
 * has no supermarket for, it fails: another city's prices must not pass for the person's (the onboarding and
 * «Cambiar de súper» keep people from getting here; an older profile still could).
 */
export async function searchLaAnonima(query: string, opts: SearchOptions = {}): Promise<StoreProduct[]> {
  await loadLimit();
  checkLimit(opts.side);
  const branch = opts.postalCode ? await laAnonimaBranch(opts.postalCode) : null;
  if (opts.postalCode && !branch) throw new Error(`laanonima: no online supermarket for ${opts.postalCode}`);
  // Our own cookies only (credentials "omit"): the phone's cookie jar is never read or written, so a branch the
  // person picked for another postal code, or the site's own default, can't leak into these prices.
  const headers: Record<string, string> = { Accept: "text/html" };
  if (branch && opts.postalCode) headers.Cookie = `Id-Sucursal-Super=${branch.id}; codigoPostal=${opts.postalCode}; seleccionocp=1`;
  // The site only searches letters, digits and spaces (cabecera_externa.js); "dulce de leche" stays as it is.
  const term = query.replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  if (!term) return [];
  const now = Date.now();
  const copy = copies.get(term) ?? 0;
  if (copy > now && copy - now <= COPY_MS) throw new StoreWait(copy);
  while (limit.blocks && probe) await probe;
  // Checked again: other searches went out meanwhile, or the one we waited for was blocked. No await from here to the request.
  checkLimit(opts.side);
  if (opts.side) limit.side.push(Date.now());
  const page = resultsPage(`${HOME}buscar/${encodeURIComponent(term)}`, headers).catch((err: unknown) => {
    throw err === BLANK || (err instanceof HttpError && err.status === 403) ? blocked(term) : err;
  });
  if (limit.blocks) {
    const done = () => {
      probe = null;
    };
    probe = page.then(done, done);
  }
  return parseLaAnonimaSearch(await page).slice(0, opts.limit ?? 8);
}

/** The page it answers a blocked phone with. */
const BLANK = new Error("laanonima: blank page");

/**
 * The results page, following its redirects by hand: a term that names a category («leche») answers 302 to
 * that category's page, and the branch cookie must go along. Only https pages on the site are followed.
 */
async function resultsPage(url: string, headers: Record<string, string>): Promise<string> {
  for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
    // A redirect's page counts too, but isn't held back.
    limit.asked.push(Date.now());
    saveLimit();
    const page = await getPage(url, { headers, credentials: "omit" });
    if (/^(\s|&nbsp;)+$/.test(page.body)) throw BLANK;
    // Answered: the block is over (unless this one was already on its way when it started).
    if (limit.blocks && limit.until <= Date.now()) {
      limit.blocks = 0;
      saveLimit();
    }
    if (page.status < 300) return page.body;
    const next = storeUrl(page.location, LA_ANONIMA_HOST);
    if (!next) throw new Error(`laanonima: redirect off the site <- ${url}`);
    url = next;
  }
  throw new Error(`laanonima: too many redirects <- ${url}`);
}

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
function decode(s: string): string {
  return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** The attributes of an HTML tag (`data-precio = "2804"` too: the site puts spaces around some). */
function attrs(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of tag.matchAll(/([\w-]+)\s*=\s*"([^"]*)"/g)) if (!out.has(m[1].toLowerCase())) out.set(m[1].toLowerCase(), decode(m[2]).trim());
  return out;
}

/** A plain decimal number ("0.5", "216"); NaN otherwise. */
const num = (s: string | undefined) => (s && /^\d+(\.\d+)?$/.test(s.trim()) ? Number(s) : NaN);
/** A price: "2804" or "2804.5". "1.500" is not one: in the cart page the same figure is written with a thousands dot. */
const priceNum = (s: string | undefined) => (s && /^\d+(\.\d{1,2})?$/.test(s.trim()) ? Number(s) : NaN);

/** The multi-buy on a product («3x2», «2da al 70%»). The «PLUS» ones need the store's own card: left out. */
function multiBuyOf(block: string): string | null {
  for (const m of block.matchAll(/class="[^"]*\bicono\s+promocion\s+promocion([\w-]+)"/g)) {
    const p = m[1].toLowerCase();
    const multi = p.match(/^(\d)x(\d)$/);
    if (multi) return `${multi[1]}x${multi[2]}`;
    const second = p.match(/^(\d)(da|do)-al-(\d{1,3})$/);
    if (second) return `${second[1]}${second[2]} al ${second[3]}%`;
  }
  return null;
}

/**
 * The products of a results (or category) page, in its order: supermarket items only, each read from its
 * «Agregar al Carrito» button. A page without that markup throws (the store changed, so the line shows as an
 * error, not as "not found"); a product that doesn't add up is skipped.
 */
export function parseLaAnonimaSearch(html: string): StoreProduct[] {
  if (typeof html !== "string" || !html.includes("producto-item")) {
    // A real search with no results still renders the grid's container.
    if (typeof html === "string" && /id="productos-container"|buscador-sin-articulos|msg-sin-resultados/.test(html)) return [];
    throw new Error("laanonima: unexpected search page");
  }
  const out: StoreProduct[] = [];
  const seen = new Set<string>();
  for (const block of html.split(/id-codigo-producto="/).slice(1)) {
    try {
      const p = productFrom(block);
      if (p && !seen.has(p.skuId)) {
        seen.add(p.skuId);
        out.push(p);
      }
    } catch {}
  }
  return out;
}

/** "Lácteos y Frescos  > Lácteos  > Leches" → "Lácteos y Frescos › Lácteos › Leches". */
function aisleOf(path: string | undefined): string | null {
  const parts = (path ?? "").split(">").map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts.join(" › ") : null;
}

function productFrom(block: string): StoreProduct | null {
  // Quoted values may hold a ">" ("Lácteos y Frescos  > Lácteos"): the tag ends at the first one outside quotes.
  const button = block.match(/<button\b(?:[^>"]|"[^"]*")*>/g)?.find((t) => /\bdata-cod-anonima\s*=/.test(t));
  if (!button) return null;
  const a = attrs(button);
  // "N": electronics and home, shipped from a warehouse; not the supermarket's cart.
  if (a.get("data-existencia-super") !== "S") return null;
  const skuId = idOf(a.get("data-cod-anonima"));
  const productId = idOf(a.get("data-idarticulo"));
  const name = textOf(a.get("data-nombre"));
  const offer = priceNum(a.get("data-precio"));
  const step = num(a.get("data-step"));
  // Both ids are digits on this site; the product id also goes into a RegExp below.
  if (!skuId || !/^\d+$/.test(skuId) || !productId || !/^\d+$/.test(productId) || !name || !isPrice(offer) || !isPrice(step) || step > 50) return null;
  const was = priceNum(a.get("data-precio_anterior"));
  // «Llevando 3, pagás c/u $ 2.033»: on a multi-buy the price is what each costs taking them all. One costs the
  // price before it, and the promo is said apart, like Coto's (coto.ts).
  const multiBuy = /class="leyenda-llevando"/.test(block);
  const shelf = multiBuy && isPrice(was) && was >= offer ? was : offer;
  const weighable = new RegExp(`id="unidades_${productId}">\\s*Kilos`).test(block) || (step < 1 && /\(kg\)|x\s*kg\b/i.test(name));
  // Weighables are priced per kg and sold in steps of `step` kg (0.5 for tomatoes): one cart unit is one step.
  const unitSize = weighable ? step : 1;
  const price = round2(shelf * unitSize);
  const listPrice = isPrice(was) && was >= shelf && was <= shelf * 3 ? round2(was * unitSize) : price;
  const content = weighable ? { amount: Math.round(step * 1000), unit: "g" as const } : parseContent(name);
  const up = weighable ? { unitPrice: shelf, unit: "kg" as const } : unitPriceFrom(price, content);
  const stock = num(block.match(/\bdata-stock\s*=\s*"([^"]*)"/)?.[1]);
  const href = block.match(/<a\s+href="([^"]+\/art_\d+\/?)"/)?.[1];
  const image = block.match(/\bdata-src="(https:\/\/[^"]+\.(?:jpe?g|png|webp))"/i)?.[1] ?? null;
  const brand = textOf(a.get("data-marca"));
  return {
    store: "laanonima",
    productId,
    skuId,
    sellerId: null,
    ean: null,
    name,
    brand: brand && brand !== "NA" ? brand : null,
    price,
    listPrice,
    ...up,
    cartUnitSize: unitSize,
    weighable,
    content,
    promo: multiBuy ? multiBuyOf(block) : null,
    // Without a stock figure the button is still there to add it: count it as available.
    available: Number.isFinite(stock) ? stock > 0 : true,
    image,
    url: storeUrl(href, LA_ANONIMA_HOST) ?? HOME,
    aisle: aisleOf(a.get("data-rutacategorias")),
  };
}

// ---------------------------------------------------------------------------
// Cart, from inside the site

/**
 * Script for WebView.injectJavaScript, run in www.laanonima.com.ar: puts the list in the site's anonymous cart and
 * reports what the store says is in it, the same contract as Cencosud's (cencosud.ts): an item already there is
 * raised to the amount asked, never lowered; what an earlier load put in (`before`, cart units per sku) and the list
 * now wants less of, or not at all, is brought down or taken out, only while it is still at the amount we put.
 *
 * `postalCode`: the site opens with its branch already set (laAnonimaSite). If the site still counts no branch as
 * chosen (`seleccionocp`), the script chooses that one the way the site does (its own
 * persistirRespuestaCodigoPostal), so the cart is priced where the app priced it.
 *
 * The cart is read from /carritoPreviewSuper, the HTML the site's own cart page refreshes itself with: a row per
 * product with its amount (kg for weighables), its step and its cart line. The row names the codAnonima (our sku)
 * only in its image's file name; when that doesn't parse, rows of this list are matched by idArticulo instead, and
 * any other row is left alone.
 *
 * Found 2026-12-21: the first add to a new cart answers 503 «El servidor tardó demasiado» and adds nothing; the same
 * call again works. Every call is retried on a 5xx.
 */
export function buildLaAnonimaInjection(items: StoreCartItem[], runId: string, before: Record<string, number> = {}, postalCode?: string): string {
  // One row per product: [codAnonima, cart units, kg per cart unit (1 when not weighed), name, idArticulo].
  const rows = items.map((i) => [i.skuId, Math.max(1, Math.round(i.qty)), i.weighable && isPrice(i.cartUnitSize) ? i.cartUnitSize : 1, i.name.slice(0, MAX_NAME), i.productId]);
  const cp = postalCode && /^\d{4}$/.test(postalCode) ? postalCode : "";
  // Plain ES2017 in the store's page. No backslashes: this is a template literal (they would need doubling).
  return `(function () {
  var ID = ${JSON.stringify(runId)};
  function post(m) { m.qc = ID; try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) {} }
  if (location.hostname !== ${JSON.stringify(LA_ANONIMA_HOST)}) { post({ type: 'wrong-host' }); return; }
  if (window.__qcRunning) { post({ type: 'busy' }); return; }
  window.__qcRunning = true;

  var list = ${JSON.stringify(rows)};
  var before = ${JSON.stringify(before)};
  var CP = ${JSON.stringify(cp)};
  var listed = {}, skuOfProduct = {};
  list.forEach(function (r) { listed[r[0]] = r; skuOfProduct[r[4]] = r[0]; });
  var own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function cookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  // A site call, retried on a 5xx (the first add to a new cart answers 503). Null when it fails.
  async function call(path, method, body) {
    for (var attempt = 0; ; attempt++) {
      var r = await fetch(path, {
        method: method,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: body ? JSON.stringify(body) : undefined
      });
      if (r.status >= 500 && attempt < 3) { await wait(700 * (attempt + 1)); continue; }
      if (!r.ok) return null;
      try { return await r.json(); } catch (e) { return null; }
    }
  }

  // What the cart holds, by codAnonima: { units, line } (units of the row's own step).
  async function readCart() {
    for (var attempt = 0; ; attempt++) {
      var r = await fetch('/carritoPreviewSuper', { credentials: 'include' });
      if (r.status >= 500 && attempt < 2) { await wait(700 * (attempt + 1)); continue; }
      if (!r.ok) throw new Error(String(r.status));
      var html = await r.text();
      if (html.indexOf('contenedor-carrito') < 0) throw new Error('not a cart');
      var cart = {}, parts = html.split('class="carrito-producto-b" id="producto_');
      for (var i = 1; i < parts.length; i++) {
        var p = parts[i];
        var product = p.slice(0, p.indexOf('"'));
        var image = p.match(/[/]productos[/][a-z][/][0-9]+[/]([0-9]+)[.](?:jpe?g|png|webp)"/i);
        // A row we can't name by sku still counts among the cart's other products.
        var sku = image ? image[1] : skuOfProduct[product] || 'articulo-' + product;
        var input = p.match(/<input class="input-group-field"[^>]*>/);
        var amount = input && input[0].match(/value="([0-9.]+)"/);
        var step = input && input[0].match(/step=" *([0-9.]+) *"/);
        var line = p.match(/data-accion="minus" data-codigo="([0-9a-zA-Z]+)"/);
        var perUnit = step ? parseFloat(step[1]) : 1;
        if (!(perUnit > 0)) perUnit = 1;
        cart[sku] = { units: Math.round((amount ? parseFloat(amount[1]) : 0) / perUnit), line: line ? line[1] : '' };
      }
      return cart;
    }
  }

  function accepted(j) { return !!(j && j.success && j.data && (j.data.statusCode === 200 || j.data.statusCode === 201)); }
  // Sets the amount. Over the most the site sells per order («la cantidad máxima … es de 24») it refuses the whole
  // amount: then as many as it takes go in, and the report says how many.
  async function setAmount(r, units) {
    var path = '/carrito/super/articulo/' + encodeURIComponent(r[0]);
    var j = await call(path, 'PUT', { cantidad: Math.round(units * r[2] * 1000) / 1000, disponibleYa: 0 });
    var refusal = j && j.data && j.data.statusCode === 400 && j.data.error && String(j.data.error.description || '');
    var most = refusal && refusal.match(/m[aá]xima[^0-9]*([0-9]+(?:[.][0-9]+)?)/i);
    var fits = most ? Math.floor(parseFloat(most[1]) / r[2] + 1e-9) : 0;
    if (fits > 0 && fits < units) await call(path, 'PUT', { cantidad: Math.round(fits * r[2] * 1000) / 1000, disponibleYa: 0 });
    return j;
  }

  // The branch of the person's postal code, chosen the way the site does it, unless it already is the chosen one.
  async function chooseBranch() {
    if (!CP || typeof persistirRespuestaCodigoPostal !== 'function') return;
    if (cookie('seleccionocp') === '1' && cookie('codigoPostal') === CP && cookie('Id-Sucursal-Super')) return;
    try {
      var r = await fetch('https://api.laanonima.com.ar/sucursal/' + CP, { credentials: 'include', headers: { Accept: 'application/json' } });
      var answer = await r.json();
      // No supermarket there: the site would clear its branch, and every add would answer «Sucursal no seleccionada».
      if (!answer || !answer.super || !answer.super.haySucursalSuper) return;
      if (!persistirRespuestaCodigoPostal(CP, answer)) return;
      if (typeof setCookie === 'function') setCookie('seleccionocp', '1', 30);
      else document.cookie = 'seleccionocp=1; path=/; domain=.laanonima.com.ar; max-age=2592000; secure; SameSite=None';
      try { actualizarUbicacionCabezal(); } catch (e) {}
    } catch (e) {}
  }

  (async function () {
    try {
      await chooseBranch();
      var had = await readCart(), added = 0, missed = [];
      for (var k = 0; k < list.length; k++) {
        var r = list[k], have = had[r[0]] ? had[r[0]].units : 0, ok = have >= r[1];
        // Raise what's short; bring down only what is still at the amount we put last time.
        if (have < r[1] || (have > r[1] && have === before[r[0]])) ok = accepted(await setAmount(r, r[1])) || ok;
        if (ok) added++; else missed.push(r[3]);
        post({ type: 'progress', done: k + 1, total: list.length, added: added, failed: missed });
      }
      // What we put last time and the list no longer has, still at our amount: out.
      for (var sku in before) {
        if (!own(before, sku) || listed[sku] || !had[sku] || had[sku].units !== before[sku] || !had[sku].line) continue;
        await call('/carrito/eliminarArticuloSuper/' + encodeURIComponent(had[sku].line), 'DELETE');
      }
      var now = await readCart(), done = 0, failed = [], loaded = {}, extra = 0;
      for (var other in now) if (own(now, other) && !listed[other]) extra++;
      list.forEach(function (r) {
        var q = now[r[0]] ? now[r[0]].units : 0, h = had[r[0]] ? had[r[0]].units : 0;
        if (q > h || (q && h === before[r[0]])) loaded[r[0]] = q;
        if (q >= r[1]) done++;
        else failed.push(q ? r[3].slice(0, 50) + ' (entraron ' + q + ' de ' + r[1] + ')' : r[3]);
      });
      post({ type: 'done', added: done, total: list.length, failed: failed, loaded: loaded, extra: extra });
    } catch (e) {
      post({ type: 'error' });
    } finally {
      window.__qcRunning = false;
    }
  })();
})();
true;`;
}

/**
 * `postalCode` and `sellsThere` (useLaAnonimaReach): when La Anónima has a supermarket there, the site opens at
 * `/?cp=<cp>`, its own link for a branch (cabecera_externa.js,
 * aplicarCodigoPostalDesdeUrl): it sets the branch of that postal code before anything else, so the cart is
 * priced where the app priced it, and a first visit skips the postal-code popup and the default branch it would
 * otherwise set (and reload for) under a load in progress.
 */
export function laAnonimaSite(postalCode?: string, sellsThere = false): StoreSite {
  // Only a postal code with a supermarket there: for one without, the site would clear its branch.
  const link = sellsThere && postalCode && /^\d{4}$/.test(postalCode) ? postalCode : null;
  // micuenta: the login and the account. super: the person's orders.
  const hosts = [LA_ANONIMA_HOST, "laanonima.com.ar", "micuenta.laanonima.com.ar", "super.laanonima.com.ar"];
  return {
    id: "laanonima",
    short: "La Anónima",
    home: link ? `${HOME}?cp=${link}` : HOME,
    host: LA_ANONIMA_HOST,
    needsLogin: false,
    payHint: "abrí el carrito y tocá «Pagar Carrito».",
    repeatAdds: false,
    isOwn: (url) => hostOf(url) !== null && hosts.includes(hostOf(url)!),
    navigation: (req) => siteNavigation(req, hosts),
    load: (items, runId, before) => buildLaAnonimaInjection(items, runId, before, postalCode),
    afterLoad: `location.href=${JSON.stringify(`${HOME}carrito#supermercado`)};true;`,
    showCart: `location.href=${JSON.stringify(`${HOME}carrito#supermercado`)};true;`,
  };
}
