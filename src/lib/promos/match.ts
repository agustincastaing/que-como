// Which of the person's payment methods meet a promo's requirements. Pure.
//
// A promo lists ways to pay (Requirement, OR between them). A method meets one
// when the bank (or wallet), the card type and the network fit, and when the
// requirement says "pagando con MODO", when the person has that app and the
// bank works with it. "No sé" (some card of that bank) meets a requirement for
// a specific card *conditionally*: the engine can show it with "si tenés
// crédito Visa", but never counts it in a notification or the "te arriesgás".

import type { InstrumentKind, Issuer, Network, PaymentMethod, Promo, Requirement, UserWallet, WalletId } from "./types";

export interface Match {
  method: PaymentMethod;
  /** The app the payment goes through ("modo"), when the promo asks for one. */
  via?: WalletId;
  /** Set when the person said "No sé" (or a debit without network): "si tenés crédito Visa". */
  conditional?: string;
}

/** Wallets with no money of their own: they only move a bank's card. */
const RAILS: WalletId[] = ["modo"];

const KIND_WORD: Record<InstrumentKind, string> = { credito: "crédito", debito: "débito", prepaga: "prepaga", "dinero-en-cuenta": "dinero en cuenta" };
const NETWORK_WORD: Record<Network, string> = { visa: "Visa", mastercard: "Mastercard", amex: "Amex", cabal: "Cabal", naranja: "Naranja" };

const orWords = (words: string[]) => (words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} o ${words[words.length - 1]}`);

/** "crédito Visa", "débito o crédito", "Visa o Mastercard". */
function cardWords(req: Pick<Requirement, "kinds" | "networks">): string {
  const kinds = (req.kinds ?? []).filter((k) => k === "credito" || k === "debito").map((k) => KIND_WORD[k]);
  const nets = (req.networks ?? []).map((n) => NETWORK_WORD[n]);
  if (kinds.length && nets.length) return `${orWords(kinds)} ${orWords(nets)}`;
  return orWords(kinds.length ? kinds : nets);
}

const isWalletMethod = (m: PaymentMethod) => m.id.startsWith("wallet:");

/** Card type and network. Undefined = no; a string = yes, on that condition; "" = yes. */
function cardFits(req: Requirement, m: PaymentMethod): string | undefined {
  const needsKind = !!req.kinds?.length;
  const needsNet = !!req.networks?.length;
  if (m.kind === "no-se") {
    if (!needsKind && !needsNet) return "";
    // A kind we never ask for ("prepaga" alone) can't be assumed from "some card".
    const words = cardWords(req);
    return words ? `si tenés ${words}` : undefined;
  }
  if (needsKind && !req.kinds!.includes(m.kind as InstrumentKind)) return undefined;
  if (needsNet) {
    if (!m.network) return `si tu ${KIND_WORD[m.kind as InstrumentKind] ?? "tarjeta"} es ${orWords(req.networks!.map((n) => NETWORK_WORD[n]))}`;
    if (!req.networks!.includes(m.network)) return undefined;
  }
  return "";
}

/** Whether `m` meets `req`. Exported for tests. */
export function meets(req: Requirement, m: PaymentMethod, wallet: UserWallet, issuers: ReadonlyMap<string, Issuer>): Match | null {
  if (req.programs?.length && !req.programs.some((p) => wallet.programs.includes(p))) return null;
  // Tiers (Éminent, Select) aren't asked in the MVP: a promo that needs one never counts.
  if (req.tiers?.length && !(m.tier && req.tiers.includes(m.tier))) return null;
  const has = (w: WalletId) => wallet.methods.some((x) => x.id === `wallet:${w}`);

  if (req.via) {
    const via = req.via;
    if (!has(via) && !m.via?.includes(via)) return null;
    if (isWalletMethod(m)) {
      // Paying with the app's own money: only that app, never a pure rail like MODO.
      if (m.issuer !== via || RAILS.includes(via)) return null;
      if (req.issuers?.length && !req.issuers.includes(m.issuer)) return null;
      if (req.kinds?.length && !req.kinds.some((k) => k === "dinero-en-cuenta" || k === "prepaga")) return null;
      if (req.networks?.length) return null;
      return { method: m, via };
    }
    if (req.issuers?.length) {
      if (!req.issuers.includes(m.issuer)) return null;
    } else if (!issuers.get(m.issuer)?.worksWith?.includes(via)) {
      // "Todos los bancos": the bank has to be one that works with that app.
      return null;
    }
    const fit = cardFits(req, m);
    return fit === undefined ? null : { method: m, via, ...(fit ? { conditional: fit } : {}) };
  }

  if (isWalletMethod(m)) {
    if (!req.issuers?.includes(m.issuer)) return null;
    if (req.kinds?.length && !req.kinds.some((k) => k === "dinero-en-cuenta" || k === "prepaga")) return null;
    if (req.networks?.length) return null;
    return { method: m };
  }
  if (req.issuers?.length && !req.issuers.includes(m.issuer)) return null;
  const fit = cardFits(req, m);
  return fit === undefined ? null : { method: m, ...(fit ? { conditional: fit } : {}) };
}

/**
 * The person's methods that can pay a promo, one entry per method (its best
 * requirement: unconditional first). Ordered with unconditional matches first.
 */
export function matchPromo(promo: Pick<Promo, "requires">, wallet: UserWallet | null, issuers: ReadonlyMap<string, Issuer>): Match[] {
  if (!wallet || wallet.status !== "completo") return [];
  const out = new Map<string, Match>();
  for (const m of wallet.methods) {
    for (const req of promo.requires) {
      const hit = meets(req, m, wallet, issuers);
      if (!hit) continue;
      const prev = out.get(m.id);
      if (!prev || (prev.conditional && !hit.conditional)) out.set(m.id, hit);
      if (!hit.conditional) break;
    }
  }
  return [...out.values()].sort((a, b) => Number(!!a.conditional) - Number(!!b.conditional));
}
