// Catálogo de bancos, billeteras y tarjetas de tienda que publica el feed, y
// cómo reconocerlos en los nombres que usa cada fuente ("Banco_Nacion",
// "logo_nacion_d.png", "banco Nacion", "BNA+").

import type { Issuer, WalletId } from "../../../../src/lib/promos/types";
import { norm } from "./text";

export interface IssuerDef extends Omit<Issuer, "logo" | "color"> {
  /** Cómo aparece en las fuentes (sobre el texto normalizado: mayúsculas, sin tildes). */
  match: RegExp;
  /** Sitio oficial, para buscar el logo (apple-touch-icon, ícono del sitio). */
  site?: string;
}

const MODO: WalletId[] = ["modo"];

export const ISSUERS: IssuerDef[] = [
  // Bancos (popularidad: cartera de tarjetas en Argentina, de mayor a menor, a ojo de buen cubero).
  { id: "bna", name: "Banco Nación", short: "BNA", kind: "banco", aliases: ["Nación", "BNA", "BNA+", "Banco de la Nación Argentina"], popularity: 1, worksWith: ["modo", "bnamas"], match: /\bBNA\b|\bB\.N\.A\.?|BANCO (?:DE LA )?NACION\b|^NACION\b|\bNACION D\b/, site: "https://www.bna.com.ar" },
  { id: "galicia", name: "Banco Galicia", short: "Galicia", kind: "banco", aliases: ["Galicia", "Galicia Más"], popularity: 2, worksWith: MODO, match: /GALICIA/, site: "https://www.galicia.ar" },
  { id: "santander", name: "Santander", short: "Santander", kind: "banco", aliases: ["Santander Río"], popularity: 3, worksWith: MODO, match: /SANTANDER/, site: "https://www.santander.com.ar" },
  { id: "provincia", name: "Banco Provincia", short: "Provincia", kind: "banco", aliases: ["Provincia", "BAPRO", "Banco de la Provincia de Buenos Aires"], popularity: 4, worksWith: ["cuentadni", "modo"], match: /BANCO (?:DE LA )?PROVINCIA(?! DE (?:CORDOBA|NEUQUEN|TIERRA|SANTA|CORRIENTES|SAN|LA RIOJA))|\bBAPRO\b/, site: "https://www.bancoprovincia.com.ar" },
  { id: "bbva", name: "BBVA", short: "BBVA", kind: "banco", aliases: ["BBVA Francés", "Francés"], popularity: 5, worksWith: MODO, match: /\bBBVA\b|\bFRANCES\b/, site: "https://www.bbva.com.ar" },
  { id: "macro", name: "Banco Macro", short: "Macro", kind: "banco", aliases: ["Macro"], popularity: 6, worksWith: MODO, match: /\bMACRO\b/, site: "https://www.macro.com.ar" },
  { id: "ciudad", name: "Banco Ciudad", short: "Ciudad", kind: "banco", aliases: ["Ciudad", "Banco de la Ciudad de Buenos Aires", "Buepp"], popularity: 7, worksWith: MODO, match: /BANCO (?:DE LA )?CIUDAD\b|^CIUDAD\b|APP (?:DE )?CIUDAD\b|\bBUEPP\b/, site: "https://www.bancociudad.com.ar" },
  { id: "icbc", name: "ICBC", short: "ICBC", kind: "banco", aliases: ["ICBC Argentina"], popularity: 8, worksWith: MODO, match: /\bICBC\b/, site: "https://www.icbc.com.ar" },
  { id: "credicoop", name: "Banco Credicoop", short: "Credicoop", kind: "banco", aliases: ["Credicoop"], popularity: 9, worksWith: MODO, match: /CREDICOOP/, site: "https://www.bancocredicoop.coop" },
  { id: "supervielle", name: "Supervielle", short: "Supervielle", kind: "banco", aliases: ["Banco Supervielle"], popularity: 10, worksWith: MODO, match: /SUPERVIELLE/, site: "https://www.supervielle.com.ar" },
  { id: "patagonia", name: "Banco Patagonia", short: "Patagonia", kind: "banco", aliases: ["Patagonia", "Patagonia 365"], popularity: 11, worksWith: MODO, match: /PATAGONIA/, site: "https://www.bancopatagonia.com.ar" },
  { id: "hipotecario", name: "Banco Hipotecario", short: "Hipotecario", kind: "banco", aliases: ["Hipotecario", "Buhobank"], popularity: 12, worksWith: MODO, match: /HIPOTECARIO|BUHO ?(?:BANK|ONE)/, site: "https://www.hipotecario.com.ar" },
  { id: "comafi", name: "Banco Comafi", short: "Comafi", kind: "banco", aliases: ["Comafi"], popularity: 13, worksWith: MODO, match: /COMAFI/, site: "https://www.comafi.com.ar" },
  { id: "columbia", name: "Banco Columbia", short: "Columbia", kind: "banco", aliases: ["Columbia"], popularity: 14, worksWith: MODO, match: /COLUMBIA/, site: "https://www.bancocolumbia.com.ar" },
  { id: "bancor", name: "Bancor", short: "Bancor", kind: "banco", aliases: ["Banco de Córdoba", "Banco Córdoba"], popularity: 15, worksWith: MODO, match: /\bBANCOR\b|BANCO (?:DE LA PROVINCIA DE )?(?:DE )?CORDOBA/, site: "https://www.bancor.com.ar" },
  { id: "santa-fe", name: "Banco Santa Fe", short: "Santa Fe", kind: "banco", aliases: ["Nuevo Banco de Santa Fe"], popularity: 16, worksWith: MODO, match: /BANCO (?:DE )?SANTA FE|BANCO_SANTA_FE/, site: "https://www.bancosantafe.com.ar" },
  { id: "entre-rios", name: "Banco Entre Ríos", short: "Entre Ríos", kind: "banco", aliases: ["Nuevo Banco de Entre Ríos"], popularity: 17, worksWith: MODO, match: /BANCO (?:DE )?ENTRE RIOS|BANCO_ENTRE_RIOS/, site: "https://www.bancoentrerios.com.ar" },
  { id: "san-juan", name: "Banco San Juan", short: "San Juan", kind: "banco", aliases: [], popularity: 18, worksWith: MODO, match: /BANCO (?:DE )?SAN JUAN/, site: "https://www.bancosanjuan.com" },
  { id: "santa-cruz", name: "Banco Santa Cruz", short: "Santa Cruz", kind: "banco", aliases: [], popularity: 19, worksWith: MODO, match: /BANCO (?:DE )?SANTA CRUZ/, site: "https://www.bancosantacruz.com" },
  { id: "corrientes", name: "Banco de Corrientes", short: "Corrientes", kind: "banco", aliases: ["Banco Corrientes"], popularity: 20, worksWith: MODO, match: /BANCO (?:DE )?CORRIENTES/, site: "https://www.bancodecorrientes.com.ar" },
  { id: "del-sol", name: "Banco del Sol", short: "del Sol", kind: "banco", aliases: ["Tarjeta Sol"], popularity: 21, match: /BANCO DEL SOL|TARJETA SOL\b|CREDITO SOL\b|^SOL$/, site: "https://www.bancodelsol.com" },
  { id: "brubank", name: "Brubank", short: "Brubank", kind: "banco", aliases: [], popularity: 22, match: /BRUBANK/, site: "https://www.brubank.com" },

  // Billeteras.
  { id: "modo", name: "MODO", short: "MODO", kind: "billetera", aliases: ["App MODO"], popularity: 1, match: /^MODO\b|\bMODO$|APP MODO|QR MODO/, site: "https://www.modo.com.ar" },
  { id: "mercadopago", name: "Mercado Pago", short: "MP", kind: "billetera", aliases: ["MercadoPago", "MP"], popularity: 2, match: /MERCADO ?PAGO/, site: "https://www.mercadopago.com.ar" },
  { id: "cuentadni", name: "Cuenta DNI", short: "Cuenta DNI", kind: "billetera", aliases: ["DNI", "Banco Provincia"], popularity: 3, worksWith: ["cuentadni"], match: /CUENTA DNI|PAGO CLAVE DNI/, site: "https://www.bancoprovincia.com.ar/cuentadni" },
  { id: "naranjax", name: "Naranja X", short: "Naranja X", kind: "billetera", aliases: ["Naranja", "Tarjeta Naranja"], popularity: 4, match: /NARANJA/, site: "https://www.naranjax.com" },
  { id: "uala", name: "Ualá", short: "Ualá", kind: "billetera", aliases: ["Uala"], popularity: 5, match: /\bUALA\b/, site: "https://www.uala.com.ar" },
  { id: "personalpay", name: "Personal Pay", short: "Personal Pay", kind: "billetera", aliases: [], popularity: 6, match: /PERSONAL PAY/, site: "https://www.personalpay.com.ar" },
  { id: "prex", name: "Prex", short: "Prex", kind: "billetera", aliases: [], popularity: 7, match: /\bPREX\b/, site: "https://www.prexcard.com.ar" },
  { id: "yoy", name: "YOY", short: "YOY", kind: "billetera", aliases: ["Billetera YOY"], popularity: 8, match: /\bYOY\b/, site: "https://www.yoy.com.ar" },

  // Tarjetas y cuentas de las cadenas.
  { id: "tarjeta-carrefour", name: "Tarjeta Carrefour", short: "Carrefour", kind: "tarjeta-de-tienda", aliases: ["Carrefour Banco", "Tarjeta de crédito Carrefour"], popularity: 1, match: /TARJETA (?:DE CREDITO )?(?:STANDARD )?(?:MASTER )?CARREFOUR|TARJETA_STANDARD_MASTER_CARREFOUR|CARREFOUR BANCO/, site: "https://www.carrefour.com.ar" },
  { id: "cuenta-carrefour", name: "Cuenta Digital Carrefour", short: "Cuenta Carrefour", kind: "tarjeta-de-tienda", aliases: ["Cuenta Digital"], popularity: 2, match: /CUENTA DIGITAL(?: DE CARREFOUR)?/, site: "https://www.carrefour.com.ar" },
  { id: "cencopay", name: "Cencopay", short: "Cencopay", kind: "tarjeta-de-tienda", aliases: ["Tarjeta Cencosud", "Cencopay Cuenta"], popularity: 3, match: /CENCO ?PAY|TARJETA CENCOSUD/, site: "https://www.cencopay.ar" },
  { id: "tarjeta-coto", name: "Tarjeta Coto TCI", short: "TCI", kind: "tarjeta-de-tienda", aliases: ["TCI", "Tarjeta Comunidad Coto"], popularity: 4, match: /\bTCI\b/, site: "https://www.coto.com.ar" },
];

const BY_ID = new Map(ISSUERS.map((i) => [i.id, i]));

export function issuerById(id: string): IssuerDef | undefined {
  return BY_ID.get(id);
}

/** Nombres genéricos: la promo aplica con cualquier medio de pago (o con los que diga el texto). */
const GENERIC = /^(?:MEDIOS DE PAGO|TODOS LOS MEDIOS(?: DE PAGO)?|OTROS[_ ]BANCOS|BILLETERAS VIRTUALES|VISA Y MASTER(?:CARD)?|VISA|MASTERCARD|MASTER|AMEX|AMERICAN EXPRESS|CABAL|BANCOS?)$/;

export function isGenericIssuerName(name: string): boolean {
  return GENERIC.test(norm(name).replace(/_/g, " "));
}

/**
 * Busca el emisor de un nombre de fuente. Devuelve el más específico: "Pagando con MODO desde
 * la app de Ciudad" → ciudad (el banco), no modo; para eso está `walletIn`.
 */
export function resolveIssuer(name: string | null | undefined): string | undefined {
  if (!name) return undefined;
  const t = norm(name).replace(/[_]/g, " ").replace(/\.(PNG|JPG|WEBP|SVG)\b/g, "");
  // Bancos antes que billeteras: "MODO BNA+" es BNA pagando con MODO.
  const banks = ISSUERS.filter((i) => i.kind === "banco" && i.match.test(t));
  if (banks.length === 1) return banks[0].id;
  if (banks.length > 1) {
    // "Banco Provincia ... Cuenta DNI" o "Nación ... BNA": el que aparece primero.
    return banks.map((b) => ({ id: b.id, at: t.search(b.match) })).sort((a, b) => a.at - b.at)[0].id;
  }
  const others = ISSUERS.filter((i) => i.kind !== "banco" && i.match.test(t));
  // Tarjetas de tienda antes que billeteras genéricas ("Cuenta Digital" no es MODO).
  others.sort((a, b) => (a.kind === "tarjeta-de-tienda" ? -1 : 0) - (b.kind === "tarjeta-de-tienda" ? -1 : 0));
  return others[0]?.id;
}

/** Todos los emisores que nombra un texto (la lista de "bancos adheridos" de un legal de MODO). */
export function issuersIn(text: string, kinds: Issuer["kind"][] = ["banco"]): string[] {
  const t = norm(text);
  return ISSUERS.filter((i) => kinds.includes(i.kind) && i.match.test(t)).map((i) => i.id);
}

/**
 * "MODO" la billetera, no "de este modo": cuenta si va con QR, app, "con/desde/a través de",
 * o si no la precede un artículo o preposición.
 */
export function mentionsModo(normalized: string): boolean {
  if (/QR (?:DE )?MODO|APP (?:DE )?MODO|(?:CON|EN|VIA|DESDE|TRAVES DE|PAGANDO CON) (?:LA )?(?:APP )?MODO\b|\bMODO (?:BNA|NFC|PAYMENT)|BNA\+ MODO/.test(normalized)) return true;
  return /(?<!\b(?:DE|DEL|ESTE|MISMO|NINGUN|ALGUN|TODO|CUALQUIER|UN|EL|OTRO|TAL)\s)\bMODO\b(?!\s+(?:DE|QUE|EN QUE|ALGUNO)\b)/.test(normalized);
}

/** La billetera por la que se paga, si el texto la nombra. */
export function walletIn(text: string): WalletId | undefined {
  const t = norm(text);
  if (/\bBNA ?\+|\bBNA MAS\b|MODO BNA\+/.test(t) && !/\bMODO\b/.test(t)) return "bnamas";
  if (mentionsModo(t)) return "modo";
  if (/MERCADO ?PAGO/.test(t)) return "mercadopago";
  if (/CUENTA DNI|CLAVE DNI/.test(t)) return "cuentadni";
  if (/PERSONAL PAY/.test(t)) return "personalpay";
  if (/\bUALA\b/.test(t)) return "uala";
  return undefined;
}

/** Lo que publica el feed: el catálogo entero (la app arma el onboarding con él). */
export function feedIssuers(logos: Record<string, { file: string; color: string } | undefined>): Issuer[] {
  return ISSUERS.map(({ match: _m, site: _s, ...rest }) => {
    const logo = logos[rest.id];
    return { ...rest, ...(logo ? { logo: `logos/${rest.id}.png`, color: logo.color } : {}) };
  });
}
