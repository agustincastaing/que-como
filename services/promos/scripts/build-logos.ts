// Baja y normaliza los logos de emisores (bancos, billeteras, tarjetas de tienda)
// y de las cadenas. Se corre a mano cuando aparece un emisor nuevo (status.json
// lista los que no tienen logo); el resultado se commitea.
//
//   tsx scripts/build-logos.ts [--raw DIR] [--only bna,modo]
//
// Fuentes, en orden: el ícono de la app oficial del emisor (APP_ICONS, para los que
// en la web solo tienen el logotipo con la palabra), el ícono oficial del sitio del
// emisor (apple-touch-icon o ícono declarado, que ya es cuadrado), y si no hay, el
// logo que la cadena usa en su propia página de promos (Carrefour, ChangoMás, Jumbo).
// Respeta robots.txt.
// Escribe:
//   assets/promos/logos/<id>.png (128×128) y <id>@2x.png (256×256)
//   services/promos/logos.json   (color de marca y de dónde salió cada logo)
//   src/lib/promos/logos.ts      (mapa de require() para usar sin conexión)
//   .local/logos-contact.png     (hoja de contactos para revisar a ojo)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { createHttp, parseRobots, robotsDisallows, USER_AGENT } from "../src/lib/http";
import { ISSUERS, resolveIssuer } from "../src/lib/issuers";
import { carrefourAttachmentUrl } from "../src/adapters/carrefour";
import { changomasAttachmentUrl } from "../src/adapters/changomas";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../../..");
const OUT = join(ROOT, "assets/promos/logos");
const MANIFEST = join(here, "../logos.json");
const MAP_FILE = join(ROOT, "src/lib/promos/logos.ts");
const RAW = process.argv.includes("--raw") ? process.argv[process.argv.indexOf("--raw") + 1] : join(here, "../.local/raw");
const ONLY = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : undefined;

const STORES: { id: string; name: string; site: string }[] = [
  { id: "coto", name: "Coto", site: "https://www.coto.com.ar" },
  { id: "carrefour", name: "Carrefour", site: "https://www.carrefour.com.ar" },
  { id: "dia", name: "Día", site: "https://diaonline.supermercadosdia.com.ar" },
  { id: "jumbo", name: "Jumbo", site: "https://www.jumbo.com.ar" },
  { id: "disco", name: "Disco", site: "https://www.disco.com.ar" },
  { id: "vea", name: "Vea", site: "https://www.vea.com.ar" },
  { id: "changomas", name: "ChangoMás", site: "https://www.masonline.com.ar" },
  { id: "laanonima", name: "La Anónima", site: "https://www.laanonima.com.ar" },
];

/**
 * Logos puntuales cuando el sitio no declara un ícono usable. Siempre del dominio
 * oficial del emisor o la cadena (el logo del encabezado de su propia web).
 */
const OVERRIDES: Record<string, string[]> = {
  icbc: ["https://www.icbc.com.ar/ICBC/css/images/icbc-logo.svg"],
  macro: ["https://d18sfile8nklfm.cloudfront.net/imagen/macrologoheader2025alternativo/logoheader_macro.svg"],
  ciudad: ["https://www.bancociudad.com.ar/institucional/resources/img/logo_nuevo.svg"],
  cencopay: ["https://cencopay.ar/wp-content/themes/cencopay/assets/images/cencopay-logo.svg"],
  personalpay: ["https://www.personal.com.ar/content/dam/teco-cms-ecosystem/componentes-cross/logo-pay.svg"],
  uala: ["https://images.ctfassets.net/6n252fx9hkkr/4pC2sp1c3LAFN8sbSxEAPi/8eeb52d65e792818376f72e9a46ba6bf/logo_uala.webp"],
  bancor: ["https://www.bancor.com.ar/assets-e2/uploads/thumbnail_favicon_512px_213b5b78c1.png"],
  supervielle: ["https://www.supervielle.com.ar/static/favicon.png"],
  patagonia: ["https://www.carrefour.com.ar/api/dataentities/FB/documents/962da28b-7dae-11eb-82ac-02f0e64629af/image/attachments/patagonia.png"],
  // Las de abajo salen de la página de promos de una cadena: el sitio propio no expone un logo usable.
  modo: ["https://www.masonline.com.ar/_v/gdn-services/attachments/financing-banks/6bbbedf1-ab40-11ee-8452-127334bd7427/image/modo.png"],
  cuentadni: ["https://www.carrefour.com.ar/api/dataentities/FB/documents/8153eb03-198c-4e73-b5a1-07ac54c4e42e/image/attachments/Cuenta-DNI-Banco-Provincia-Logo-Vector.svg-.png"],
  yoy: ["https://www.masonline.com.ar/_v/gdn-services/attachments/financing-banks/7daf51ea-1f6b-11ef-8452-0e6ca8a392fd/image/YOY_Chico.png"],
  dia: ["https://diaio.vtexassets.com/assets/vtex.file-manager-graphql/images/2ed8a7a3-95d4-4db2-897c-1370d972f8cd___35f8793fd5e07272ffdf01407f8cc7b5.svg"],
  jumbo: ["https://jumboargentinaio.vtexassets.com/assets/vtex/assets-builder/jumboargentinaio.store-theme/8.0.21/img/logos/logo-jumbo___298a91c7745ef5319749159e7332eec5.svg"],
};

/** [x, y, ancho, alto] en fracciones del lado del ícono. */
type Rect = [number, number, number, number];

/**
 * Ícono de la app oficial en el App Store argentino, para los emisores cuyo sitio
 * solo da el logotipo con la palabra: achicado a 28 px no se lee y repite el nombre
 * que la app ya escribe al lado. El ícono lo publica el emisor mismo y es su símbolo
 * sobre su color, ya cuadrado. Va primero, antes que OVERRIDES y el sitio.
 *
 * `app` es el id del App Store: si la URL deja de andar, la nueva sale de
 * https://itunes.apple.com/lookup?id=<app>&country=ar (artworkUrl512).
 * `erase` tapa con el color de fondo el sello de país que traen algunos ("AR").
 * `inset` recorta el borde: esquinas negras o un marco que vienen en la imagen.
 */
const APP_ICONS: Record<string, { app: number; url: string; erase?: Rect; inset?: number }> = {
  santander: { app: 626971464, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/1b/2a/f6/1b2af688-7dd0-49ab-f72e-5fc95e4344fd/AppIcon-0-0-1x_U007epad-0-1-0-sRGB-85-220.png/512x512bb.jpg", erase: [0.63, 0.12, 0.32, 0.21] },
  icbc: { app: 994922054, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/ad/37/75/ad37750e-f2d1-b762-b15a-6e7304f54711/AppIcon-0-0-1x_U007emarketing-0-11-0-0-85-220.png/512x512bb.jpg" },
  provincia: { app: 910702923, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/f4/eb/a6/f4eba65e-4cc9-ff87-45f3-1eb724b002dd/AppIcon-0-0-1x_U007epad-0-1-85-220.png/512x512bb.jpg", inset: 0.04 },
  bbva: { app: 748231035, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/b5/cf/8b/b5cf8bc1-e6ff-7c59-4b7f-589ca01d045d/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/512x512bb.jpg", erase: [0.68, 0.64, 0.29, 0.24] },
  macro: { app: 6651860993, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/6f/dd/57/6fdd57fe-ede9-1f4a-78ab-aaec5052c354/AppIcon-0-0-1x_U007epad-0-1-85-220.png/512x512bb.jpg" },
  ciudad: { app: 1515534818, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/c6/61/4a/c6614a3e-94d2-b4df-c546-3cdcfd2e1efc/AppIcon-0-0-1x_U007emarketing-0-8-0-sRGB-85-220.png/512x512bb.jpg", inset: 0.04 },
  credicoop: { app: 6459479073, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/a5/ab/0f/a5ab0fac-a770-5a0f-eb31-33bcd2d6967a/AppIcon-1x_U007emarketing-0-11-0-0-85-220-0.png/512x512bb.jpg" },
  patagonia: { app: 1178757002, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/88/42/9c/88429ca2-836e-0008-7afb-7c5984577cf3/AppIcon-1x_U007emarketing-0-11-0-85-220-0.png/512x512bb.jpg" },
  columbia: { app: 6498297113, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/06/41/c0/0641c0b5-9d5c-9eeb-83c0-576de5225e36/AppIcon-1x_U007emarketing-0-8-0-85-220-0.png/512x512bb.jpg" },
  modo: { app: 1530606263, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/21/07/b1/2107b13d-9e3b-59fa-8ab4-85bd3ac88d15/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/512x512bb.jpg" },
  cuentadni: { app: 1436655618, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/97/7a/ba/977aba41-e46a-39c9-d9f2-2c5be16221b2/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/512x512bb.jpg" },
  naranjax: { app: 1452691757, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/5d/6b/b8/5d6bb866-5331-ae0e-06f0-01537f926169/AppIcon-5-0-0-1x_U007emarketing-0-6-0-85-220.png/512x512bb.jpg" },
  uala: { app: 1279808159, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/39/fe/b5/39feb59f-fb2f-a112-1245-50bcd31894f8/AppIcon-0-0-1x_U007ephone-0-1-0-85-220.png/512x512bb.jpg" },
  personalpay: { app: 1548817439, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/5a/36/01/5a360135-6f98-251c-80d7-8ef66f5dfe9d/AppIcon-0-0-1x_U007emarketing-0-11-0-85-220.png/512x512bb.jpg" },
  cencopay: { app: 1177993951, url: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/a0/78/16/a07816cb-c41f-8d40-11d2-15daa3b0b8f8/AppIcon-0-1x_U007emarketing-0-8-0-85-220-0.png/512x512bb.jpg" },
};

/** Ícono de app listo para normalizar: sin borde recortable y sin sello de país. */
async function prepareAppIcon(buf: Buffer, opts: { erase?: Rect; inset?: number }): Promise<Buffer> {
  let img = sharp(buf);
  const { width = 0, height = 0 } = await img.metadata();
  if (opts.inset) {
    const dx = Math.round(width * opts.inset);
    const dy = Math.round(height * opts.inset);
    buf = await img.extract({ left: dx, top: dy, width: width - 2 * dx, height: height - 2 * dy }).png().toBuffer();
    img = sharp(buf);
  }
  if (opts.erase) {
    const { data, info } = await img.clone().raw().toBuffer({ resolveWithObject: true });
    const [x, y, w, h] = opts.erase;
    // El color de fondo es el de la esquina de arriba a la izquierda.
    const patch = await sharp({ create: { width: Math.round(w * info.width), height: Math.round(h * info.height), channels: 3, background: { r: data[0], g: data[1], b: data[2] } } }).png().toBuffer();
    // composite antes de cualquier resize: sharp ordena resize primero dentro de un mismo pipeline.
    buf = await img.composite([{ input: patch, left: Math.round(x * info.width), top: Math.round(y * info.height) }]).png().toBuffer();
  }
  return buf;
}

const http = createHttp();

/** GET de un binario con el mismo chequeo de robots.txt que el pipeline. */
async function fetchBuffer(url: string): Promise<Buffer> {
  const res = await rawRequest(url);
  return Buffer.from(await res.arrayBuffer());
}

const robots = new Map<string, string[]>();
async function rawRequest(url: string): Promise<Response> {
  const u = new URL(url);
  if (!robots.has(u.origin)) {
    const r = await fetch(`${u.origin}/robots.txt`, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    robots.set(u.origin, r && r.ok ? parseRobots(await r.text()) : []);
  }
  const rule = robotsDisallows(robots.get(u.origin)!, u.pathname + u.search);
  if (rule) throw new Error(`robots.txt no permite ${url} (${rule})`);
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(20_000), redirect: "follow" });
  if (!res.ok) throw new Error(`${res.status} <- ${url}`);
  return res;
}

/** Íconos declarados en el HTML de un sitio, del más grande al más chico. */
async function siteIcons(site: string): Promise<string[]> {
  let html = "";
  try {
    html = await http.text(site);
  } catch (e) {
    console.warn(`  ${site}: ${(e as Error).message}`);
  }
  const out: { url: string; score: number }[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = tag.match(/rel=["']([^"']+)["']/i)?.[1].toLowerCase() ?? "";
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    if (!href || !/icon/.test(rel) || /mask-icon/.test(rel)) continue;
    const size = Number(tag.match(/sizes=["'](\d+)x\d+["']/i)?.[1] ?? (/apple-touch/.test(rel) ? 180 : 32));
    const url = new URL(href.replace(/&amp;/g, "&"), site).toString();
    const isSvg = /\.svg(\?|$)/i.test(url);
    out.push({ url, score: (isSvg ? 400 : size) + (/apple-touch/.test(rel) ? 50 : 0) });
  }
  out.sort((a, b) => b.score - a.score);
  // Íconos declarados que valen la pena (≥ 96 px o SVG); los .ico van al final.
  const icons = out.filter((o) => o.score >= 96 && !/\.ico(\?|$)/i.test(o.url)).map((o) => o.url);
  icons.push(new URL("/apple-touch-icon.png", site).toString());
  // Logo del encabezado: <img> con "logo" en src, alt o class (menos los blancos, que son para fondos oscuros).
  const header: string[] = [];
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/logo/i.test(tag) || /blanc|white|negativ|footer|play|app-?store|aaip|fiscal|qr/i.test(tag)) continue;
    const src = tag.match(/\bsrc=["']([^"']+)["']/i)?.[1];
    if (!src || src.startsWith("data:")) continue;
    header.push(new URL(src.replace(/&amp;/g, "&"), site).toString());
  }
  const icos = out.filter((o) => /\.ico(\?|$)/i.test(o.url)).map((o) => o.url);
  icos.push(new URL("/favicon.ico", site).toString());
  return [...new Set([...icons, ...header.slice(0, 3), ...icos])];
}

/** Un .ico con PNG adentro (la mayoría de los modernos): devuelve el PNG más grande. */
function pngFromIco(buf: Buffer): Buffer | null {
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return null;
  const count = buf.readUInt16LE(4);
  let best: { size: number; data: Buffer } | null = null;
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16;
    const w = buf[e] || 256;
    const len = buf.readUInt32LE(e + 8);
    const off = buf.readUInt32LE(e + 12);
    const data = buf.subarray(off, off + len);
    if (data.subarray(0, 4).toString("hex") === "89504e47" && (!best || w > best.size)) best = { size: w, data };
  }
  return best?.data ?? null;
}

interface Normalized {
  png1x: Buffer;
  png2x: Buffer;
  color: string;
  square: boolean;
}

/** Color dominante: el tono más frecuente que no sea blanco, negro ni transparente. */
async function dominantColor(img: ReturnType<typeof sharp>): Promise<string | null> {
  const { data, info } = await img.clone().resize(48, 48, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const buckets = new Map<string, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 200) continue;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max > 235 && min > 225) continue; // blanco
    if (max < 30) continue; // negro
    const key = `${r >> 4},${g >> 4},${b >> 4}`;
    const bk = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    // Los colores saturados pesan más: el gris del texto no es la marca.
    const weight = 1 + ((max - min) / 255) * 3;
    bk.n += weight;
    bk.r += r * weight;
    bk.g += g * weight;
    bk.b += b * weight;
    buckets.set(key, bk);
  }
  const best = [...buckets.values()].sort((a, b) => b.n - a.n)[0];
  if (!best) return null;
  const hex = (v: number) => Math.round(v / best.n).toString(16).padStart(2, "0");
  return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`.toUpperCase();
}

async function normalize(buf: Buffer, { trim = true } = {}): Promise<Normalized | null> {
  // Algunos SVG traen "&" sin escapar y librsvg los rechaza.
  const head = buf.subarray(0, 300).toString("utf8");
  if (/<svg|<\?xml/i.test(head)) buf = Buffer.from(buf.toString("utf8").replace(/&(?!#?\w+;)/g, "&amp;"));
  let img = sharp(buf, { density: 300 }).rotate();
  const meta = await img.metadata();
  if (!meta.width || !meta.height) return null;
  // Recorte de bordes vacíos (blanco o transparente). No en los íconos de app: el
  // fondo de color es parte de la marca y trim() lo tomaría por borde.
  if (trim) {
    try {
      const trimmed = await img.clone().trim({ threshold: 12 }).png().toBuffer();
      img = sharp(trimmed);
    } catch {
      /* imagen lisa: se usa tal cual */
    }
  }
  const m = await img.metadata();
  const w = m.width ?? 1;
  const h = m.height ?? 1;
  if (Math.max(w, h) < 48) return null; // muy chico: se vería borroso
  const ratio = w / h;
  const square = ratio > 0.85 && ratio < 1.18;
  const color = await dominantColor(img);
  if (!color) return null; // todo blanco o transparente: logo para fondo oscuro
  const render = async (size: number) => {
    if (square) {
      // Ícono de app: ocupa todo, sobre blanco por si trae transparencia.
      return img.clone().resize(size, size, { fit: "cover" }).flatten({ background: "#FFFFFF" }).png({ compressionLevel: 9, palette: true, quality: 90 }).toBuffer();
    }
    // Logotipo apaisado: centrado con margen, sobre blanco.
    const inner = Math.round(size * 0.8);
    const fitted = await img.clone().resize(inner, inner, { fit: "inside" }).png().toBuffer();
    return sharp({ create: { width: size, height: size, channels: 4, background: "#FFFFFF" } })
      .composite([{ input: fitted, gravity: "center" }])
      .png({ compressionLevel: 9, palette: true, quality: 90 })
      .toBuffer();
  };
  return { png1x: await render(128), png2x: await render(256), color, square };
}

/**
 * Logos que las cadenas usan en su propia página de promos (catálogos de bancos de
 * Carrefour y ChangoMás, imágenes de bancos de Jumbo), leídos de .local/raw.
 * Se saltean los combinados con MODO ("Logo Id - MODO3_ICBC"): no son el logo del banco.
 */
function chainHints(): Record<string, string[]> {
  const hints: Record<string, string[]> = {};
  const add = (name: string, url: string) => {
    const id = resolveIssuer(name);
    if (!id || (id !== "modo" && /modo/i.test(url))) return;
    (hints[id] ??= []).includes(url) || hints[id].push(url.replace(/^http:/, "https:"));
  };
  const read = (id: string) => (existsSync(join(RAW, `${id}.json`)) ? JSON.parse(readFileSync(join(RAW, `${id}.json`), "utf8")) : null);
  const cf = read("carrefour");
  for (const b of cf?.banks ?? []) if (b.image) add(b.name, carrefourAttachmentUrl("FB", b.id, b.image));
  for (const c of cf?.cards ?? []) if (c.image) add(c.name, carrefourAttachmentUrl("FC", c.id, c.image));
  const cs = read("cencosud");
  if (cs?.value) for (const p of JSON.parse(cs.value)) for (const b of p.banks ?? []) if (b.image) add(b.name, b.image);
  const cm = read("changomas");
  for (const b of cm?.banks ?? []) if (b.image) add(b.name, changomasAttachmentUrl("financing-banks", b.id, b.image));
  for (const c of cm?.cards ?? []) if (c.image) add(c.name, changomasAttachmentUrl("financing-cards", c.id, c.image));
  return hints;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const manifest: Record<string, { color: string; source: string; kind: "emisor" | "cadena" }> = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : {};
  const hints = chainHints();
  const targets = [
    ...ISSUERS.map((i) => ({ id: i.id, name: i.name, site: i.site, kind: "emisor" as const })),
    ...STORES.map((s) => ({ ...s, kind: "cadena" as const })),
  ].filter((t) => !ONLY || ONLY.includes(t.id));

  for (const t of targets) {
    const app = APP_ICONS[t.id];
    const candidates = [...(app ? [app.url] : []), ...(OVERRIDES[t.id] ?? []), ...(t.site ? await siteIcons(t.site) : []), ...(hints[t.id] ?? [])];
    let done = false;
    for (const url of candidates) {
      try {
        const isApp = url === app?.url;
        let buf = await fetchBuffer(url);
        if (app && isApp) buf = await prepareAppIcon(buf, app);
        if (buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1) {
          const png = pngFromIco(buf); // sharp no lee .ico
          if (!png) continue;
          buf = png;
        }
        const n = await normalize(buf, { trim: !isApp });
        if (!n) continue;
        writeFileSync(join(OUT, `${t.id}.png`), n.png1x);
        writeFileSync(join(OUT, `${t.id}@2x.png`), n.png2x);
        manifest[t.id] = { color: n.color, source: url, kind: t.kind };
        console.log(`${t.id.padEnd(18)} ${n.color} ${n.square ? "ícono " : "logo  "} ${(n.png1x.length / 1024).toFixed(1)}+${(n.png2x.length / 1024).toFixed(1)} KB  ${url}`);
        done = true;
        break;
      } catch (e) {
        if (process.argv.includes("--verbose")) console.warn(`  ${t.id}: ${(e as Error).message}`);
      }
    }
    if (!done) console.warn(`${t.id.padEnd(18)} SIN LOGO (probé ${candidates.length} URLs)`);
  }
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(MANIFEST, JSON.stringify(sorted, null, 2) + "\n");

  const ids = Object.keys(sorted).filter((id) => existsSync(join(OUT, `${id}.png`)));
  writeFileSync(
    MAP_FILE,
    `// Generado por services/promos/scripts/build-logos.ts: no editar a mano.
// Copia local de los logos que publica el feed (logos/<id>.png), para mostrarlos sin conexión.
// Metro elige solo el @2x en pantallas retina.

export const PROMO_LOGOS: Readonly<Record<string, number>> = {
${ids.map((id) => `  ${/^[a-z]+$/.test(id) ? id : JSON.stringify(id)}: require("../../../assets/promos/logos/${id}.png"),`).join("\n")}
};

/** Color de marca por id (respaldo del chip si el logo no carga). */
export const PROMO_LOGO_COLORS: Record<string, string> = {
${ids.map((id) => `  ${/^[a-z]+$/.test(id) ? id : JSON.stringify(id)}: "${sorted[id].color}",`).join("\n")}
};
`,
  );

  // Hoja de contactos para revisar.
  const cols = 8;
  const cell = 140;
  const rows = Math.ceil(ids.length / cols);
  const tiles = await Promise.all(
    ids.map(async (id, i) => ({
      input: await sharp(join(OUT, `${id}.png`)).resize(128, 128).png().toBuffer(),
      left: (i % cols) * cell + 6,
      top: Math.floor(i / cols) * (cell + 18) + 6,
    })),
  );
  const labels = Buffer.from(
    `<svg width="${cols * cell}" height="${rows * (cell + 18)}" xmlns="http://www.w3.org/2000/svg">${ids
      .map((id, i) => `<text x="${(i % cols) * cell + 70}" y="${Math.floor(i / cols) * (cell + 18) + 150}" font-size="13" font-family="sans-serif" text-anchor="middle">${id}</text>`)
      .join("")}</svg>`,
  );
  mkdirSync(join(here, "../.local"), { recursive: true });
  await sharp({ create: { width: cols * cell, height: rows * (cell + 18), channels: 4, background: "#E8E8E8" } })
    .composite([...tiles, { input: labels, left: 0, top: 0 }])
    .png()
    .toFile(join(here, "../.local/logos-contact.png"));
  console.log(`\n${ids.length} logos → ${OUT}\nmapa → ${MAP_FILE}\nhoja de contactos → services/promos/.local/logos-contact.png`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
