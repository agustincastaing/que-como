// Lo que devuelve cada adaptador: una promo a medio armar, con la evidencia
// (textos y campos crudos) que después usan la extracción y la validación.

import type {
  Cap,
  Channel,
  ExclusionTag,
  InstrumentKind,
  Network,
  Promo,
  PromoSource,
  ProgramId,
  WalletId,
  Weekday,
} from "../../../../src/lib/promos/types";
import type { StoreId } from "../../../../src/lib/types";
import { type CapsReading, unsupportedProgram } from "./text";

export interface Draft {
  sourceId: string;
  sourceKind: PromoSource["kind"];
  /** Id de la promo en la fuente (estable mientras la fuente no la cambie). */
  nativeId: string;
  stores: StoreId[];
  formats?: Promo["formats"];
  /** null: la fuente no dice el canal. */
  channels: Channel[] | null;
  /** Cómo se decidió el canal, para el log. */
  channelEvidence?: string;
  weekdays: Weekday[];
  benefit: Promo["benefit"];

  /** Emisores aceptados ([] = cualquiera). */
  issuers: string[];
  via?: WalletId;
  how?: "qr" | "nfc" | "tarjeta" | "cualquiera";
  kinds?: InstrumentKind[];
  networks?: Network[];
  tiers?: string[];
  programs?: ProgramId[];

  validFrom?: string;
  validTo?: string;
  /** De dónde salió la vigencia: un campo de la fuente, el legal o "mes en curso" (supuesto). */
  datesFrom?: "campo" | "legal" | "supuesto";

  /** Texto corto de la cadena o la billetera (título, subtítulo, observación). */
  shortText: string;
  /** Legal completo, si hay. */
  legalText?: string;
  /** El legal habla de otro período (p. ej. octubre cuando la promo es de noviembre). */
  legalStale?: boolean;
  legalUrl: string;
  /** Campos crudos con números (para la regla "el número tiene que estar en la fuente"). */
  structured: Record<string, string | number | boolean | null | undefined>;

  caps?: Cap[];
  /** Tope conocido: la fuente lo da estructurado, dice "sin tope", o se leyó del texto. */
  capsKnown?: boolean;
  capsAssumed?: boolean;
  minPurchase?: number;
  settlement?: "en-el-acto" | "reintegro";
  refundWithinDays?: number;
  excludes?: ExclusionTag[];
  withStoreOffers?: boolean | "no-dice";

  /** Motivos que bajan la confianza (los escribe la validación). */
  flags: string[];
  /** Avisos para las condiciones ("El legal no aclara el período del tope"). */
  notes: string[];
  fetchedAt: string;
}

/** Lo que un adaptador descarta a propósito, con el motivo, para status.json. */
export interface Skipped {
  reason: string;
  detail: string;
}

export interface ParseResult {
  drafts: Draft[];
  skipped: Skipped[];
  /** Promos que la fuente lista en total (con historia y vencidas). */
  rawCount: number;
  /** Logos que la fuente trae por emisor (para el script de logos). */
  logoHints?: Record<string, string>;
}

export interface FetchContext {
  http: import("./http").Http;
  now: Date;
  today: string;
}

export interface Adapter<Raw = unknown> {
  id: string;
  kind: PromoSource["kind"];
  /** Página pública que mira una persona (para el link "según Coto"). */
  url: string;
  /** Si no aporta promos propias y solo confirma las de otras fuentes. */
  confirmOnly?: boolean;
  fetch(ctx: FetchContext): Promise<Raw>;
  parse(raw: Raw, ctx: { today: string; fetchedAt: string }): ParseResult;
}

export function baseDraft(p: Omit<Draft, "flags" | "notes"> & Partial<Pick<Draft, "flags" | "notes">>): Draft {
  return { flags: [], notes: [], ...p };
}

/** Los tres campos de tope de un borrador, de una lectura de readCaps. */
export function capsFields(r: CapsReading): Pick<Draft, "caps" | "capsKnown" | "capsAssumed"> {
  return { caps: r.caps, capsKnown: r.known, capsAssumed: r.assumed };
}

/** Si el texto nombra un programa que la app no modela, la promo se anota como salteada: true = saltearla. */
export function skipUnsupported(text: string, label: string, skipped: Skipped[]): boolean {
  const unsupported = unsupportedProgram(text);
  if (unsupported) skipped.push({ reason: `programa-no-soportado:${unsupported}`, detail: label });
  return !!unsupported;
}
