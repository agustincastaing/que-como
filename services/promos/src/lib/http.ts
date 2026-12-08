// Pedidos a las fuentes: User-Agent honesto, timeout, un reintento y robots.txt.
// Una corrida pide cada endpoint una sola vez (lo mismo que abrir la página en un navegador).

export const USER_AGENT =
  "Mozilla/5.0 (compatible; QueComoPromos/1.0; +https://github.com/agustincastaing/que-como)";

export interface Http {
  text(url: string, init?: RequestInit): Promise<string>;
  json<T = unknown>(url: string, init?: RequestInit): Promise<T>;
}

const robotsCache = new Map<string, Promise<string[]>>();

/** Reglas "Disallow" que aplican a `User-agent: *` (o a nosotros). */
export function parseRobots(body: string): string[] {
  const groups: { agents: string[]; disallow: string[] }[] = [];
  let current: { agents: string[]; disallow: string[] } | null = null;
  let lastWasAgent = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (key === "disallow" && current && value) current.disallow.push(value);
    }
  }
  const ours = groups.filter((g) => g.agents.some((a) => a === "*" || a.includes("quecomo")));
  return ours.flatMap((g) => g.disallow);
}

/** Coincidencia de robots.txt con comodines (`*`) y fin de línea (`$`). */
export function robotsDisallows(rules: string[], pathAndQuery: string): string | null {
  for (const rule of rules) {
    const pattern = rule.startsWith("/") || rule.startsWith("*") ? rule : `/${rule}`;
    const re = new RegExp(
      "^" +
        pattern
          .split("*")
          .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
          .join(".*")
          .replace(/\\\$$/, "$"),
    );
    if (re.test(pathAndQuery)) return rule;
  }
  return null;
}

async function robotsFor(origin: string, fetchImpl: typeof fetch): Promise<string[]> {
  let p = robotsCache.get(origin);
  if (!p) {
    p = fetchImpl(`${origin}/robots.txt`, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(15_000) })
      .then(async (r) => (r.ok ? parseRobots(await r.text()) : []))
      .catch(() => []);
    robotsCache.set(origin, p);
  }
  return p;
}

class RobotsError extends Error {}

export function createHttp(fetchImpl: typeof fetch = fetch): Http {
  async function request(url: string, init: RequestInit = {}): Promise<Response> {
    const u = new URL(url);
    const rule = robotsDisallows(await robotsFor(u.origin, fetchImpl), u.pathname + u.search);
    if (rule) throw new RobotsError(`robots.txt de ${u.host} no permite ${u.pathname} (Disallow: ${rule})`);
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetchImpl(url, {
          ...init,
          headers: { "User-Agent": USER_AGENT, "Accept-Language": "es-AR,es;q=0.9", ...(init.headers ?? {}) },
          signal: AbortSignal.timeout(45_000),
        });
        if (res.status >= 500 && attempt === 0) {
          lastErr = new Error(`${res.status} ${res.statusText} <- ${url}`);
          await new Promise((r) => setTimeout(r, 2_000));
          continue;
        }
        if (!res.ok) throw new Error(`${res.status} ${res.statusText} <- ${url}`);
        return res;
      } catch (e) {
        lastErr = e;
        if (attempt === 0 && !(e instanceof Error && /^4\d\d /.test(e.message))) {
          await new Promise((r) => setTimeout(r, 2_000));
          continue;
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
  return {
    async text(url, init) {
      return (await request(url, init)).text();
    },
    async json<T>(url: string, init?: RequestInit) {
      const res = await request(url, { ...init, headers: { Accept: "application/json", ...(init?.headers ?? {}) } });
      return (await res.json()) as T;
    },
  };
}
