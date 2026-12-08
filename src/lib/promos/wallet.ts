// The person's payment methods (UserWallet) and what's used of each cap
// (CapUsage): how they're stored, sanitized and edited. Pure.
//
// Only issuers and card types, never numbers or BINs (Ley 25.326). Method ids:
//   "<banco>:debito", "<banco>:credito:visa", "<banco>:no-se"  a bank card ("No sé" = some card of that bank)
//   "wallet:<billetera>"                                       money in an app (Mercado Pago, Cuenta DNI…)
//   "<tarjeta-de-tienda>:credito"                              a store card (Tarjeta Carrefour)
// A bank card is usable through the wallets the person has that the bank works
// with (`via`, from Issuer.worksWith): Galicia + MODO → pays with MODO's QR.

import { mondayOf } from "../calendar";
import { asArray, isDateString, isRecord, listOf, oneOf } from "../guards";
import { KINDS, NETWORKS, PROGRAMS, WALLETS } from "./feed-schema";
import type { CapUsage, InstrumentKind, Issuer, Network, PaymentMethod, UserWallet, WalletId } from "./types";

const ISSUER_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const STATUSES: UserWallet["status"][] = ["completo", "salteado", "sin-tarjetas"];
const ORIGINS: CapUsage["origin"][] = ["estimado", "declarado", "agotado"];
const isStatus = oneOf(STATUSES);
const isOrigin = oneOf(ORIGINS);
const isKind = oneOf(KINDS);
const isNetwork = oneOf(NETWORKS);
const isWalletId = oneOf(WALLETS);

/** Cap usage older than this is from a period long gone. */
const CAP_USAGE_TTL_MS = 62 * 24 * 3600_000;

function sanitizeMethod(raw: unknown): PaymentMethod | null {
  if (!isRecord(raw) || typeof raw.issuer !== "string" || !ISSUER_ID.test(raw.issuer)) return null;
  const kind = raw.kind === "no-se" || isKind(raw.kind) ? raw.kind : null;
  if (!kind) return null;
  const m: PaymentMethod = { id: "", issuer: raw.issuer, kind };
  if (isNetwork(raw.network)) m.network = raw.network;
  if (typeof raw.tier === "string" && raw.tier) m.tier = raw.tier;
  const via = listOf(raw.via, isWalletId);
  if (via.length) m.via = via;
  // The id is derived, so two entries for the same card collapse into one.
  m.id = typeof raw.id === "string" && raw.id.startsWith("wallet:") && isWalletId(raw.issuer) ? `wallet:${raw.issuer}` : methodId(m);
  return m;
}

export function methodId(m: Pick<PaymentMethod, "issuer" | "kind" | "network">): string {
  if (m.kind === "no-se" || m.kind === "debito") return `${m.issuer}:${m.kind}`;
  return m.network ? `${m.issuer}:${m.kind}:${m.network}` : `${m.issuer}:${m.kind}`;
}

/** A stored wallet, field by field. Null when there's nothing usable (the person is asked again). */
export function sanitizeWallet(raw: unknown): UserWallet | null {
  if (!isRecord(raw) || !isStatus(raw.status)) return null;
  const methods: PaymentMethod[] = [];
  for (const m of asArray(raw.methods)) {
    const method = sanitizeMethod(m);
    if (method && !methods.some((x) => x.id === method.id)) methods.push(method);
  }
  const programs = listOf(raw.programs, oneOf(PROGRAMS));
  let status = raw.status;
  // "completo" with nothing left (every method unreadable) would read as "no promos for you": ask again instead.
  if (status === "completo" && !methods.length) return null;
  if (status !== "completo" && methods.length) status = "completo";
  return { methods, programs, status, updatedAt: isDateString(raw.updatedAt) ? raw.updatedAt : new Date(0).toISOString() };
}

export function sanitizeCapUsage(raw: unknown, now = new Date()): CapUsage[] {
  if (!Array.isArray(raw)) return [];
  const out: CapUsage[] = [];
  for (const u of raw) {
    if (!isRecord(u) || typeof u.key !== "string" || !u.key || u.key.length > 160) continue;
    if (typeof u.used !== "number" || !Number.isFinite(u.used) || u.used < 0) continue;
    if (!isOrigin(u.origin) || !isDateString(u.updatedAt)) continue;
    if (now.getTime() - Date.parse(u.updatedAt) > CAP_USAGE_TTL_MS) continue;
    if (out.some((x) => x.key === u.key)) continue;
    out.push({ key: u.key, used: Math.round(u.used), origin: u.origin, updatedAt: u.updatedAt });
  }
  return out.slice(0, 100);
}

// ---------------------------------------------------------------------------
// Picks: what the "¿Con qué pagás?" step edits

/** The chips under each bank. "no-se" is the default: some card of that bank. */
export type CardKey = "debito" | "credito:visa" | "credito:mastercard" | "credito:amex" | "no-se";
export const CARD_KEYS: CardKey[] = ["debito", "credito:visa", "credito:mastercard", "credito:amex", "no-se"];
const isCardKey = oneOf(CARD_KEYS);
export const CARD_LABEL: Record<CardKey, string> = {
  debito: "Débito",
  "credito:visa": "Crédito Visa",
  "credito:mastercard": "Crédito Mastercard",
  "credito:amex": "Amex",
  "no-se": "No sé",
};

export interface WalletPicks {
  /** Banks in the order they were picked, with their cards. */
  banks: { issuer: string; cards: CardKey[] }[];
  /** Wallet apps switched on. */
  wallets: WalletId[];
  /** Store cards (Tarjeta Carrefour). */
  storeCards: string[];
  /** "No tengo tarjetas ni billeteras". */
  none: boolean;
}

export const EMPTY_PICKS: WalletPicks = { banks: [], wallets: [], storeCards: [], none: false };

export function hasPicks(p: WalletPicks) {
  return p.banks.length > 0 || p.wallets.length > 0 || p.storeCards.length > 0;
}

export function sanitizePicks(raw: unknown): WalletPicks | null {
  if (!isRecord(raw)) return null;
  const banks: WalletPicks["banks"] = [];
  for (const b of asArray(raw.banks)) {
    if (!isRecord(b) || typeof b.issuer !== "string" || !ISSUER_ID.test(b.issuer) || banks.some((x) => x.issuer === b.issuer)) continue;
    const cards = listOf(b.cards, oneOf(CARD_KEYS));
    banks.push({ issuer: b.issuer, cards: cards.length ? cards : ["no-se"] });
  }
  const wallets = listOf(raw.wallets, isWalletId);
  const storeCards = listOf(raw.storeCards, (s): s is string => typeof s === "string" && ISSUER_ID.test(s));
  const picks = { banks, wallets, storeCards, none: false };
  return { ...picks, none: raw.none === true && !hasPicks(picks) };
}

/** Toggle a card chip: a real card replaces "No sé"; nothing left goes back to "No sé". */
export function toggleCard(cards: CardKey[], key: CardKey): CardKey[] {
  if (key === "no-se") return ["no-se"];
  const next = cards.includes(key) ? cards.filter((k) => k !== key) : [...cards.filter((k) => k !== "no-se"), key];
  return next.length ? next : ["no-se"];
}

function cardMethod(issuer: string, key: CardKey): PaymentMethod {
  const [kind, network] = key.split(":") as [InstrumentKind | "no-se", Network | undefined];
  const m: PaymentMethod = { id: "", issuer, kind, ...(network ? { network } : {}) };
  m.id = methodId(m);
  return m;
}

/** The wallet the picks describe. `skipped` = "Prefiero no decirlo". */
export function walletFromPicks(picks: WalletPicks, issuers: readonly Issuer[], { skipped = false, now = new Date() } = {}): UserWallet {
  const updatedAt = now.toISOString();
  if (skipped || (!hasPicks(picks) && !picks.none)) return { methods: [], programs: [], status: "salteado", updatedAt };
  if (!hasPicks(picks)) return { methods: [], programs: [], status: "sin-tarjetas", updatedAt };
  const byId = new Map(issuers.map((i) => [i.id, i]));
  const methods: PaymentMethod[] = [];
  for (const { issuer, cards } of picks.banks) {
    const via = picks.wallets.filter((w) => byId.get(issuer)?.worksWith?.includes(w));
    for (const key of cards) methods.push({ ...cardMethod(issuer, key), ...(via.length ? { via } : {}) });
  }
  // A store card (Tarjeta Carrefour) is a credit card.
  for (const issuer of picks.storeCards) methods.push({ id: `${issuer}:credito`, issuer, kind: "credito" });
  for (const w of picks.wallets) methods.push({ id: `wallet:${w}`, issuer: w, kind: "dinero-en-cuenta" });
  return { methods, programs: [], status: "completo", updatedAt };
}

/** Back to picks, to edit a saved wallet. */
export function picksFromWallet(wallet: UserWallet | null, issuers: readonly Issuer[]): WalletPicks | null {
  if (!wallet) return null;
  const kindOf = new Map(issuers.map((i) => [i.id, i.kind]));
  const picks: WalletPicks = { banks: [], wallets: [], storeCards: [], none: wallet.status === "sin-tarjetas" };
  for (const m of wallet.methods) {
    if (m.id.startsWith("wallet:")) {
      if (!picks.wallets.includes(m.issuer as WalletId)) picks.wallets.push(m.issuer as WalletId);
      continue;
    }
    if (kindOf.get(m.issuer) === "tarjeta-de-tienda") {
      if (!picks.storeCards.includes(m.issuer)) picks.storeCards.push(m.issuer);
      continue;
    }
    const key = m.kind === "credito" && m.network ? `credito:${m.network}` : m.kind === "credito" ? "no-se" : m.kind;
    if (!isCardKey(key)) continue;
    const bank = picks.banks.find((b) => b.issuer === m.issuer);
    if (bank) bank.cards = toggleCard(bank.cards, key);
    else picks.banks.push({ issuer: m.issuer, cards: [key] });
  }
  return picks;
}

// ---------------------------------------------------------------------------
// Cap usage keys

/** The period a cap counts in, on `day`. "compra" has none. */
export function periodKey(period: "dia" | "semana" | "mes" | "vigencia", day: string, promo: { validFrom: string; validTo: string }): string {
  if (period === "dia") return day;
  if (period === "semana") return mondayOf(day);
  if (period === "mes") return day.slice(0, 7);
  return `${promo.validFrom}_${promo.validTo}`;
}

