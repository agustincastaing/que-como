// The stores' search endpoints are the ones their own websites call from a browser, and the app
// calls them the same way. See docs/DATA-SOURCES.md.
export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

/** Longest a store call may take. */
export const REQUEST_TIMEOUT_MS = 12_000;

// Runs on the phone: native fetch has no CORS, so the app talks to the stores
// directly (no proxy server). AbortSignal.timeout isn't in every RN runtime.
export function getJson<T = unknown>(url: string, init: RequestInit = {}): Promise<T> {
  return request(url, { ...init, headers: { Accept: "application/json", ...(init.headers ?? {}) } }, (res) => res.json() as Promise<T>);
}

export interface Page {
  status: number;
  /** Where a redirect points to, as the server wrote it. */
  location: string | null;
  /** The HTML; empty for a redirect. */
  body: string;
}

/**
 * An HTML page, for a store that has no JSON search (La Anónima). Redirects are not followed: the
 * caller decides where to go, and sends its own headers again (the platform may not carry them over).
 */
export function getPage(url: string, init: RequestInit = {}): Promise<Page> {
  return request(url, { ...init, redirect: "manual", headers: { Accept: "text/html", ...(init.headers ?? {}) } }, async (res) =>
    isRedirect(res.status) ? { status: res.status, location: res.headers.get("location"), body: "" } : { status: res.status, location: null, body: await res.text() },
  );
}

const isRedirect = (status: number) => status >= 300 && status < 400;

/** A store's answer that wasn't a success, with its status (403: a firewall turned the phone away). */
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The longest a StoreWait may ask to wait: one further ahead than this means the phone's clock moved. */
export const MAX_WAIT_MS = 2 * 3600_000;
/** Whether a wait until `until` still holds. A clock set back must not leave anyone waiting for good. */
export const isWaiting = (until: number, now: number) => until > now && until - now <= MAX_WAIT_MS;

/**
 * We chose not to ask the store until `until`: our own limit is reached, or (`blocked`) it turned this phone away.
 * Not the store failing: the line keeps our estimate and is asked again then.
 */
export class StoreWait extends Error {
  readonly until: number;
  readonly blocked: boolean;
  /** This very request met the block; the ones after it weren't made. */
  readonly seen: boolean;
  constructor(until: number, blocked = false, seen = false) {
    super(`${blocked ? "paused: the store turned this phone away" : "our limit of searches is reached"}, until ${new Date(until).toISOString()}`);
    this.until = until;
    this.blocked = blocked;
    this.seen = seen;
  }
}

async function request<T>(url: string, init: RequestInit, read: (res: Response) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The abort asks the platform's fetch to stop; the deadline is what guarantees the call ends. The
  // global fetch is expo/fetch (native, SDK 58), and a request that ignored the abort would hang
  // forever, and with it every caller sharing that search (stores/index.ts), until a relaunch.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new Error(`timeout <- ${url}`));
    }, REQUEST_TIMEOUT_MS);
  });
  const call = (async () => {
    const res = await fetch(url, { ...init, headers: { "User-Agent": UA, ...(init.headers ?? {}) }, signal: ctrl.signal });
    const redirectAsked = init.redirect === "manual" && isRedirect(res.status);
    if (!res.ok && !redirectAsked) throw new HttpError(res.status, `${res.status} ${res.statusText} <- ${url}`);
    return read(res);
  })();
  try {
    return await Promise.race([call, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Store answers are untrusted input: a schema change, a bad product or a
// compromised edge must cost one product, never the whole search or a "$ NaN".

/** A price we can add up: a finite number above zero (NaN, null, "1.234" and 0 are not). */
export const isPrice = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** A non-empty id from a string or a number field; null otherwise. */
export function idOf(v: unknown): string | null {
  if (typeof v === "string") return v.trim() ? v.trim() : null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

export const textOf = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * A link we're willing to open as the store's: https, on exactly `host`, with
 * no credentials or custom port. Relative paths resolve against the host.
 * Anything else (another site, http:, javascript:, itms-apps:…) is null.
 */
export function storeUrl(raw: unknown, host: string): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim(), `https://${host}/`);
    if (u.protocol !== "https:" || u.hostname !== host || u.port || u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Normalize each product on its own: one that throws or comes back null is skipped, the rest of the search survives. */
export function normalizeEach<T>(raw: unknown[], normalize: (p: unknown) => T | null): T[] {
  const out: T[] = [];
  for (const p of raw) {
    try {
      const n = normalize(p);
      if (n) out.push(n);
    } catch {}
  }
  return out;
}

/** Pack content from a product name: "Leche 1 L", "Arroz 500 g", "x 200 cc.", "Pack 6 x 1,5 Lts", "Huevos x 12". */
export function parseContent(name: string): { amount: number; unit: "g" | "ml" | "u" } | null {
  const s = name.toLowerCase().replace(/(\d),(\d)/g, "$1.$2");
  const re =
    /(?:(\d+)\s*x\s*)?(\d+(?:\.\d+)?)\s*(kg|kgs|kgm|kilo|kilos|g|gr|grs|grm|grms|gramos|l|lt|lts|ltr|ltrs|litro|litros|ml|mlt|cc|cm3|cmq)\b\.?/g;
  let m: RegExpExecArray | null;
  let last: RegExpExecArray | null = null;
  while ((m = re.exec(s))) last = m;
  if (last) {
    const count = last[1] ? Number(last[1]) : 1;
    const qty = Number(last[2]) * count;
    const u = last[3];
    if (["kg", "kgs", "kgm", "kilo", "kilos"].includes(u)) return { amount: qty * 1000, unit: "g" };
    if (["g", "gr", "grs", "grm", "grms", "gramos"].includes(u)) return { amount: qty, unit: "g" };
    if (["l", "lt", "lts", "ltr", "ltrs", "litro", "litros"].includes(u)) return { amount: qty * 1000, unit: "ml" };
    return { amount: qty, unit: "ml" };
  }
  const units = s.match(/(?:x\s*(\d+)\s*(?:u|uds?|un|uni|unid|unidades)?\b)|(?:(\d+)\s*(?:u|uds?|un|uni|unid|unidades)\b)/);
  if (units) return { amount: Number(units[1] ?? units[2]), unit: "u" };
  return null;
}

export function unitPriceFrom(price: number, content: ReturnType<typeof parseContent>) {
  if (!content || content.unit === "u") return { unitPrice: price, unit: "un" as const };
  return { unitPrice: round2(price / (content.amount / 1000)), unit: content.unit === "g" ? ("kg" as const) : ("l" as const) };
}


/**
 * Tiny in-memory TTL cache, per device: it lives as long as the app's JS
 * runtime and starts empty on every launch. Each phone talks to the stores
 * itself, so there is nothing shared between people (no server, no Redis).
 * What must outlive a restart is persisted on its own (see stores/index.ts).
 */
export class TtlCache<V> {
  private map = new Map<string, { v: V; at: number }>();
  // Plain fields, not parameter properties: scripts/ run this file with Node's type stripping.
  private ttlMs: number;
  private max: number;
  constructor(ttlMs: number, max = 2000) {
    this.ttlMs = ttlMs;
    this.max = max;
  }
  get(k: string): V | undefined {
    const e = this.map.get(k);
    if (!e) return undefined;
    if (Date.now() - e.at > this.ttlMs) {
      this.map.delete(k);
      return undefined;
    }
    return e.v;
  }
  set(k: string, v: V) {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value as string);
    this.map.set(k, { v, at: Date.now() });
  }
  clear() {
    this.map.clear();
  }
}

/** Run async work with bounded concurrency. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
