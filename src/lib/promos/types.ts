// Contrato del feed de promos bancarias y medios de pago.
// Lo escribe el pipeline (services/promos) y lo lee la app (FEED_URL en feed.ts).
// Diseño y razones: docs/PROMOS.md. Cambiar algo acá = subir `schema`.

import type { StoreId } from "../types";

/** The feed's freshness contract: no savings figures from a feed older than this, whatever its `staleAfter` says. The pipeline sets `staleAfter` with it too. */
export const STALE_AFTER_MS = 72 * 3600_000;

/** 0 = domingo, como Date.getDay(), siempre en hora de Argentina. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type Channel = "sucursal" | "online";
export type Network = "visa" | "mastercard" | "amex" | "cabal" | "naranja";
export type InstrumentKind = "credito" | "debito" | "prepaga" | "dinero-en-cuenta";
export type WalletId = "modo" | "mercadopago" | "cuentadni" | "naranjax" | "uala" | "personalpay" | "bnamas";
export type ProgramId = "jubilado" | "mas-club" | "mi-carrefour" | "comunidad-coto";
export type ExclusionTag = "carniceria" | "bebidas-alcoholicas" | "electro" | "perfumeria" | "limpieza" | "otras";

/** Catálogo (viene en el feed): bancos, billeteras y tarjetas de tienda. */
export interface Issuer {
  id: string;                    // "bna", "galicia", "tarjeta-carrefour"
  name: string;                  // "Banco Nación"
  short: string;                 // "BNA": texto del chip si el logo no carga
  /** Logo, relativo a la raíz del feed ("logos/bna.png"); la app trae una copia para usar sin conexión. */
  logo?: string;
  /** Color de marca para el chip de respaldo ("#0A3D7A"). */
  color?: string;
  kind: "banco" | "billetera" | "tarjeta-de-tienda";
  aliases: string[];             // ["Nación", "BNA+"] para la búsqueda
  popularity: number;            // puesto en "los más usados": 1 = el más usado (BNA); sin dato, al final (UNRANKED)
  worksWith?: WalletId[];        // Galicia → ["modo"]: tenerlo habilita sugerir MODO
  tiers?: string[];              // ["Éminent"], ["Select", "Women"]
}

/** Lo que la persona dice que tiene. Sin números ni BINs. */
export interface PaymentMethod {
  id: string;                    // "galicia:credito:visa", "galicia:no-se", "wallet:mercadopago"
  issuer: string;
  kind: InstrumentKind | "no-se";
  network?: Network;
  tier?: string;
  via?: WalletId[];              // apps donde la tiene cargada (["modo"])
}

export interface UserWallet {
  methods: PaymentMethod[];
  programs: ProgramId[];
  status: "completo" | "salteado" | "sin-tarjetas";  // "salteado" ≠ "no tengo"
  updatedAt: string;
}

export interface Cap {
  amount: number;                // en pesos
  period: "compra" | "dia" | "semana" | "mes" | "vigencia";
  per: "persona" | "cuenta" | "tarjeta" | "banco" | "cuit";
}

/** Una forma válida de pagar para que aplique. La promo pide cualquiera de ellas (OR). */
export interface Requirement {
  issuers?: string[];            // vacío = cualquier banco (las de MODO "todos los bancos")
  kinds?: InstrumentKind[];
  networks?: Network[];
  tiers?: string[];
  via?: WalletId;                // "pagando con QR de MODO"
  how?: "qr" | "nfc" | "tarjeta" | "cualquiera";
  programs?: ProgramId[];        // jubilados
}

export interface PromoSource {
  kind: "cadena" | "banco" | "billetera" | "prensa";
  id: string;                    // "coto-multicanal", "modo-pages"
  url: string;                   // legal o página a la que linkeamos
  fetchedAt: string;
  textHash: string;              // para no re-extraer si no cambió
}

export interface Promo {
  id: string;                    // estable entre corridas
  stores: StoreId[];
  formats?: ("hiper" | "market" | "express" | "maxi")[];
  channels: Channel[];
  weekdays: Weekday[];           // [] = todos los días de la vigencia
  dates?: string[];              // días puntuales, si la fuente los da ("2026-11-02", …)
  benefit:
    | { type: "porcentaje"; pct: number }
    | { type: "monto-fijo"; amount: number }
    | { type: "cuotas"; count: number };            // se muestran, no suman al ahorro
  settlement: "en-el-acto" | "reintegro";
  refundWithinDays?: number;
  caps: Cap[];                   // puede haber varios (por compra y por mes)
  minPurchase?: number;
  requires: Requirement[];
  excludes: ExclusionTag[];
  stacking: {
    withStoreOffers: boolean | "no-dice";           // 2x1, 2da al 70 %
    stacksWith?: string[];                           // "Extra BNA" se suma a "MODO martes"
    exclusiveGroup?: string;                         // no acumulable entre sí
  };
  validFrom: string;             // "2026-11-01" (inclusive, ART)
  validTo: string;               // "2026-11-30" (inclusive, ART)
  title: string;                 // "25 % con MODO"
  conditions: string[];          // 3-5 líneas cortas, nuestras palabras
  legalUrl: string;
  sources: PromoSource[];
  verifiedAt: string;
  confidence: "alta" | "media" | "baja";
  sponsored?: never;             // reservado: si algún día hay patrocinio, va marcado y no toca el ranking
}

export interface PromoFeed {
  schema: 1;
  generatedAt: string;
  staleAfter: string;            // generatedAt + 72 h
  sources: { id: string; ok: boolean; lastOkAt: string; count: number }[];
  issuers: Issuer[];
  promos: Promo[];
}

/** Lo usado del tope, por mes, en el teléfono. */
export interface CapUsage {
  key: string;                   // `${promoGroup}:${methodId}:${periodKey}` ("modo-dia:galicia:2026-11")
  used: number;                  // pesos de beneficio ya consumidos
  origin: "estimado" | "declarado" | "agotado";      // "ya usé el tope este mes" → agotado
  updatedAt: string;
}
