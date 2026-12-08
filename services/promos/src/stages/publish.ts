// Publicación: salud por fuente (con "lo último bueno"), escritura atómica del
// feed, archivo de feeds anteriores, diff y status.json.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Promo, PromoFeed } from "../../../../src/lib/promos/types";
import type { Draft } from "../lib/draft";

export interface SourceHealth {
  consecutiveFailures: number;
  lastOkAt?: string;
  lastError?: string;
  /** Cantidad anómala vista en la corrida anterior: si se repite, se acepta como la nueva normalidad. */
  pendingCount?: number;
}

export interface LastGood {
  at: string;
  count: number;
  drafts: Draft[];
}

export type SourceResult = { ok: true; count: number } | { ok: false; error: string };

export interface Decision {
  accept: boolean;
  reason?: string;
  health: SourceHealth;
}

/** Cambio de cantidad que dispara "mantener lo último bueno" (más del 50 %; docs/PROMOS.md §2). */
const MAX_COUNT_CHANGE = 0.5;
/** Una cantidad anómala repetida (±20 %) en la corrida siguiente se acepta. */
const CONFIRM_TOLERANCE = 0.2;

export function decideSource(prev: SourceHealth | undefined, lastGood: Pick<LastGood, "count"> | undefined, result: SourceResult, nowIso: string): Decision {
  const failures = prev?.consecutiveFailures ?? 0;
  const reject = (reason: string, pendingCount?: number): Decision => ({
    accept: false,
    reason,
    health: { consecutiveFailures: failures + 1, lastOkAt: prev?.lastOkAt, lastError: reason, ...(pendingCount != null ? { pendingCount } : {}) },
  });
  const accept = (reason?: string): Decision => ({ accept: true, reason, health: { consecutiveFailures: 0, lastOkAt: nowIso } });

  if (!result.ok) return reject(result.error);
  if (result.count === 0) return reject("0 promos");
  if (lastGood && lastGood.count > 0) {
    const change = Math.abs(result.count - lastGood.count) / lastGood.count;
    if (change > MAX_COUNT_CHANGE) {
      const pending = prev?.pendingCount;
      if (pending != null && Math.abs(result.count - pending) / Math.max(pending, 1) <= CONFIRM_TOLERANCE) {
        return accept(`cambio de ${lastGood.count} a ${result.count} promos, confirmado en dos corridas seguidas`);
      }
      return reject(`cambio de ${lastGood.count} a ${result.count} promos (más del ${MAX_COUNT_CHANGE * 100} %): se mantiene lo último bueno hasta que se repita`, result.count);
    }
  }
  return accept();
}

// ------------------------------------------------------------------ archivos

export function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

/** Escribe y renombra: nginx nunca sirve un archivo a medio escribir. */
export function writeAtomic(file: string, data: string | Buffer): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

/** "2026-11-01T09" en hora de Argentina. */
function archiveStamp(iso: string): string {
  return new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 13);
}

export function archiveFeed(promosDir: string, feedJson: string, generatedAt: string, keep = 30): string {
  const dir = join(promosDir, "archive");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${archiveStamp(generatedAt)}.json`);
  writeAtomic(file, feedJson);
  const all = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}T\d{2}\.json$/.test(f)).sort();
  for (const f of all.slice(0, Math.max(0, all.length - keep))) rmSync(join(dir, f));
  return file;
}

/** Copia los logos normalizados (repo → público) si cambiaron. */
export function syncLogos(fromDir: string, toDir: string): number {
  if (!existsSync(fromDir)) return 0;
  mkdirSync(toDir, { recursive: true });
  let copied = 0;
  for (const f of readdirSync(fromDir)) {
    if (!f.endsWith(".png")) continue;
    const src = join(fromDir, f);
    const dst = join(toDir, f);
    if (existsSync(dst) && statSync(dst).size === statSync(src).size && hash(readFileSync(dst)) === hash(readFileSync(src))) continue;
    copyFileSync(src, `${dst}.tmp`);
    renameSync(`${dst}.tmp`, dst);
    copied++;
  }
  return copied;
}

const hash = (b: Buffer) => createHash("sha1").update(b).digest("hex");

// ------------------------------------------------------------------ diff

const comparable = (p: Promo) => JSON.stringify({ ...p, verifiedAt: undefined, sources: p.sources.map((s) => ({ ...s, fetchedAt: undefined })) });

export interface FeedDiff {
  added: string[];
  removed: string[];
  changed: string[];
  unchanged: number;
}

export function diffFeeds(prev: PromoFeed | undefined, next: PromoFeed): FeedDiff {
  const before = new Map((prev?.promos ?? []).map((p) => [p.id, p]));
  const after = new Map(next.promos.map((p) => [p.id, p]));
  const diff: FeedDiff = { added: [], removed: [], changed: [], unchanged: 0 };
  for (const [id, p] of after) {
    const b = before.get(id);
    if (!b) diff.added.push(id);
    else if (comparable(b) !== comparable(p)) diff.changed.push(id);
    else diff.unchanged++;
  }
  for (const id of before.keys()) if (!after.has(id)) diff.removed.push(id);
  return diff;
}
