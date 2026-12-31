// Salud de súpers y estimados semanales: las reglas, sin red ni disco (run.mjs hace el resto).
// Sin imports en tiempo de ejecución: run.mjs lo carga con node pelado (type stripping).
//
// Un súper está roto cuando, después de un reintento:
//   requests-fail  la mayoría de las líneas fallan (HTTP, timeout, bloqueo)
//   not-found      la mayoría vuelve sin producto
//   zero-price     algún precio es 0 o no es un número
//   absurd-price   dos o más precios (o la mayoría) fuera de 0,2×–5× nuestro estimado

export type Problem = "requests-fail" | "not-found" | "zero-price" | "absurd-price";

export interface LineSample {
  ingredientId: string;
  status: "ok" | "not-found" | "error";
  product?: string;
  /** Lo que cobra el súper por lo que elegimos (qty × precio). */
  cost?: number;
  /** Cuánto del ingrediente cubre, en la unidad del catálogo. */
  covers?: number;
  /** Precio de un paquete del catálogo, normalizado (packPrice). */
  packPrice?: number;
  /** Nuestro estimado para un paquete (el feed publicado o ingredients.json). */
  estimate: number;
  /** packPrice / estimate. */
  ratio?: number;
}

export interface StoreCheck {
  id: string;
  ok: boolean;
  problem: Problem | null;
  /** Una línea de evidencia para quien arregla (sin datos personales). */
  sample: string | null;
  errored: number;
  notFound: number;
  lines: LineSample[];
}

/** Banda sana de un precio contra el estimado; la misma que acepta la app (src/lib/estimates.ts). */
export const BAND = { min: 0.2, max: 5 } as const;

/**
 * El precio de exactamente un paquete del catálogo, sacando la compra de más por redondeo
 * (mismo cálculo que scripts/calibrate-prices.mjs).
 */
export function packPrice(cost: number, covers: number, packSize: number): number {
  return (cost * packSize) / Math.max(covers, packSize * 0.5);
}

export const outOfBand = (ratio: number) => !(ratio >= BAND.min && ratio <= BAND.max);

const ars = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;

/**
 * Qué le pasa a un súper según las líneas de prueba. `firstError` es el mensaje de una búsqueda
 * que falló (para la muestra): resolveCart se traga los errores.
 */
export function judgeStore(id: string, lines: LineSample[], firstError?: string): StoreCheck {
  const errored = lines.filter((l) => l.status === "error");
  const notFound = lines.filter((l) => l.status === "not-found");
  const ok = lines.filter((l) => l.status === "ok");
  const base = { id, errored: errored.length, notFound: notFound.length, lines };
  const broken = (problem: Problem, sample: string): StoreCheck => ({ ...base, ok: false, problem, sample });

  const zero = ok.find((l) => !(typeof l.cost === "number" && Number.isFinite(l.cost) && l.cost > 0) || !(typeof l.packPrice === "number" && Number.isFinite(l.packPrice)));
  if (zero) return broken("zero-price", `${zero.ingredientId}: «${zero.product ?? "?"}» cuesta ${String(zero.cost)}`);

  const n = lines.length;
  if ((errored.length + notFound.length) * 2 > n) {
    if (errored.length >= notFound.length) {
      return broken("requests-fail", `${errored.length} de ${n} búsquedas fallaron (${errored.map((l) => l.ingredientId).join(", ")}): ${firstError ?? "sin mensaje"}`);
    }
    return broken("not-found", `${notFound.length} de ${n} sin producto: ${notFound.map((l) => l.ingredientId).join(", ")}`);
  }

  const absurd = ok.filter((l) => l.ratio !== undefined && outOfBand(l.ratio));
  if (absurd.length >= 2 || (absurd.length && absurd.length * 2 > ok.length)) {
    const worst = [...absurd].sort((a, b) => Math.abs(Math.log(b.ratio!)) - Math.abs(Math.log(a.ratio!)))[0];
    return broken(
      "absurd-price",
      `${absurd.length} de ${ok.length} precios fuera de banda; ${worst.ingredientId}: «${worst.product ?? "?"}» ${ars(worst.packPrice!)} por paquete, estimado ${ars(worst.estimate)} (${worst.ratio!.toFixed(2)}×)`,
    );
  }
  return { ...base, ok: true, problem: null, sample: null };
}

// ---------------------------------------------------------------------------
// Estimados

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

const round10 = (n: number) => Math.round(n / 10) * 10;

export interface EstimateInput {
  id: string;
  /** El valor de ingredients.json (la app descarta lo que quede fuera de BAND contra este). */
  bundled: number;
  /** El último publicado (o el de ingredients.json si nunca se publicó). */
  previous: number;
  /** Precio de un paquete en cada súper que lo tiene (packPrice). */
  samples: number[];
}

export interface EstimateChange {
  id: string;
  from: number;
  to: number;
  /** La mediana antes de recortar el salto. */
  raw: number;
  stores: number;
  clamped: boolean;
}

export interface EstimatesResult {
  prices: Record<string, number>;
  changes: EstimateChange[];
  /** Sin precio en al menos `minStores` súpers: queda el valor anterior. */
  failed: { id: string; stores: number }[];
  failedShare: number;
  publish: boolean;
  /** Por qué no se publica (va en la alerta), o null. */
  problem: string | null;
}

export interface EstimatesOptions {
  /** Salto máximo por semana contra el valor anterior (0,35 = ±35 %). */
  maxMove?: number;
  minStores?: number;
  /** Más de esta fracción de ingredientes sin dato: no se publica nada. */
  maxFailedShare?: number;
}

/**
 * Mediana entre súpers por ingrediente (redondeada a $10), con el salto recortado a ±maxMove contra el
 * valor anterior y siempre dentro de BAND contra el de ingredients.json. Las muestras fuera de BAND contra
 * el anterior no cuentan (un producto mal elegido no mueve la mediana).
 */
export function computeEstimates(items: EstimateInput[], { maxMove = 0.35, minStores = 2, maxFailedShare = 0.3 }: EstimatesOptions = {}): EstimatesResult {
  const prices: Record<string, number> = {};
  const changes: EstimateChange[] = [];
  const failed: EstimatesResult["failed"] = [];
  for (const it of items) {
    const samples = it.samples.filter((s) => Number.isFinite(s) && s > 0 && !outOfBand(s / it.previous));
    if (samples.length < minStores) {
      failed.push({ id: it.id, stores: samples.length });
      prices[it.id] = it.previous;
      continue;
    }
    const raw = round10(median(samples));
    const lo = Math.max(it.previous * (1 - maxMove), it.bundled * BAND.min);
    const hi = Math.min(it.previous * (1 + maxMove), it.bundled * BAND.max);
    const to = Math.round(Math.min(Math.max(raw, lo), hi));
    prices[it.id] = to;
    if (to !== it.previous) changes.push({ id: it.id, from: it.previous, to, raw, stores: samples.length, clamped: to !== raw });
  }
  const failedShare = items.length ? failed.length / items.length : 1;
  const publish = failedShare <= maxFailedShare;
  return {
    prices,
    changes,
    failed,
    failedShare,
    publish,
    problem: publish ? null : `${failed.length} de ${items.length} ingredientes sin precio en ${minStores} súpers o más: no se publicó (${failed.slice(0, 8).map((f) => f.id).join(", ")}${failed.length > 8 ? ", …" : ""})`,
  };
}

// ---------------------------------------------------------------------------
// Alerta

export interface AlertBody {
  day: string;
  stores: { id: string; problem: Problem; sample: string }[];
  estimates: string | null;
}

/** El cuerpo del webhook, o null si no hay nada roto. */
export function alertBody(day: string, stores: StoreCheck[], estimatesProblem: string | null): AlertBody | null {
  const broken = stores.filter((s) => !s.ok).map((s) => ({ id: s.id, problem: s.problem!, sample: s.sample ?? "" }));
  return broken.length || estimatesProblem ? { day, stores: broken, estimates: estimatesProblem } : null;
}

/** Una alerta por día, y solo mientras algo esté roto. */
export const shouldAlert = (body: AlertBody | null, lastAlertDay: string | null) => !!body && body.day !== lastAlertDay;

/** YYYY-MM-DD en Argentina. */
export function artDay(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
