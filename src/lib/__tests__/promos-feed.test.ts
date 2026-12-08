import AsyncStorage from "@react-native-async-storage/async-storage";
import snapshot from "./fixtures/promos-feed.json";
import published from "@/data/promos-snapshot.json";
import { BUNDLED_SNAPSHOT, FEED_TTL_MS, FEED_URL, getPromoFeed, logoUrl, refreshPromoFeed, resetPromoFeed, restorePromoFeed } from "@/lib/promos/feed";
import { byPopularity, freshness, MAX_PROMOS, sanitizeFeed, sanitizePromo, showable, UNRANKED } from "@/lib/promos/feed-schema";
import { getPromoLocal, reportPromo, resetPromoLocal, restorePromoLocal, sanitizeLocal } from "@/lib/promos/local";
import type { PromoFeed } from "@/lib/promos/types";

const KEY = "que-como:promos:feed";
const base = (snapshot as { promos: Record<string, unknown>[] }).promos.find((p) => p.id === "dia-modo-vie-sab")!;

describe("sanitizeFeed", () => {
  it("refuses another schema or a feed without a date", () => {
    expect(sanitizeFeed({ ...snapshot, schema: 2 })).toBeNull();
    expect(sanitizeFeed({ ...snapshot, generatedAt: "ayer" })).toBeNull();
    expect(sanitizeFeed("hola")).toBeNull();
  });

  it("drops each promo that doesn't fit the contract and keeps the rest", () => {
    const bad = [
      { ...base, id: "a", stores: ["walmart"] },
      { ...base, id: "b", caps: [{ amount: "20.000", period: "mes", per: "banco" }] },
      { ...base, id: "c", validTo: "2026-10-01" },
      { ...base, id: "d", weekdays: [8] },
      { ...base, id: "e", benefit: { type: "porcentaje", pct: 140 } },
      { ...base, id: "f", legalUrl: "javascript:alert(1)" },
      { ...base, id: "g", requires: [{ kinds: ["cheque"] }] },
      { ...base, id: "h", confidence: "muy alta" },
      { ...base, id: "dia-modo-vie-sab", title: "duplicado" },
    ];
    const feed = sanitizeFeed({ ...snapshot, promos: [base, ...bad] })!;
    expect(feed.promos.map((p) => p.id)).toEqual(["dia-modo-vie-sab"]);
    expect(feed.promos[0].title).toBe("20 % con MODO");
  });

  it("keeps unknown stores out but the promo in when another store is known", () => {
    expect(sanitizePromo({ ...base, stores: ["dia", "walmart"] })?.stores).toEqual(["dia"]);
  });

  it("only accepts a relative logo path", () => {
    const issuers = [
      { id: "bna", name: "Banco Nación", kind: "banco", logo: "logos/bna.png" },
      { id: "x", name: "X", kind: "banco", logo: "../../etc/passwd.png" },
      { id: "y", name: "Y", kind: "banco", logo: "https://evil.example/y.png" },
    ];
    const feed = sanitizeFeed({ ...snapshot, issuers })!;
    expect(feed.issuers.map((i) => i.logo)).toEqual(["logos/bna.png", undefined, undefined]);
    expect(logoUrl(feed.issuers[0])).toBe(new URL("/logos/bna.png", FEED_URL).href);
  });
});

describe("what a feed may carry", () => {
  it("links only to the chains, MODO and known issuers, over https", () => {
    expect(sanitizePromo({ ...base, legalUrl: "https://bna-beneficios.example/login" })).toBeNull();
    expect(sanitizePromo({ ...base, legalUrl: "https://www.coto.com.ar.evil.example/legales" })).toBeNull();
    expect(sanitizePromo({ ...base, legalUrl: "http://www.modo.com.ar/promos" })).toBeNull();
    expect(sanitizePromo({ ...base, legalUrl: "https://user@www.modo.com.ar/promos" })).toBeNull();
    expect(sanitizePromo({ ...base, legalUrl: "https://www.modo.com.ar/promos/x" })?.legalUrl).toBe("https://www.modo.com.ar/promos/x");
    expect(sanitizePromo({ ...base, legalUrl: "https://diaonline.supermercadosdia.com.ar/legales" })).not.toBeNull();
    // A source elsewhere is dropped, the promo stays.
    const p = sanitizePromo({ ...base, sources: [{ kind: "banco", id: "x", url: "https://evil.example/", fetchedAt: "", textHash: "" }] })!;
    expect(p.sources).toEqual([]);
  });

  it("cuts long text and strips control characters", () => {
    const p = sanitizePromo({ ...base, title: `20 %\u0007 con MODO ${"x".repeat(500)}`, conditions: ["a\nb", "y".repeat(1000), ""] })!;
    expect(p.title.length).toBeLessThanOrEqual(120);
    expect(p.title.startsWith("20 % con MODO")).toBe(true);
    expect(p.conditions[0]).toBe("a b");
    expect(p.conditions[1].length).toBeLessThanOrEqual(300);
  });

  it(`keeps at most ${MAX_PROMOS} promos`, () => {
    const many = Array.from({ length: MAX_PROMOS + 50 }, (_, i) => ({ ...base, id: `p${i}` }));
    expect(sanitizeFeed({ ...snapshot, promos: many })!.promos).toHaveLength(MAX_PROMOS);
  });

  it("ranks issuers most used first (1 = Banco Nación); one without a rank goes last", () => {
    const feed = sanitizeFeed({ ...snapshot, issuers: [
      { id: "brubank", name: "Brubank", kind: "banco", popularity: 27 },
      { id: "nuevo", name: "Banco Nuevo", kind: "banco" },
      { id: "bna", name: "Banco Nación", kind: "banco", popularity: 1 },
      { id: "galicia", name: "Banco Galicia", kind: "banco", popularity: 2 },
    ] })!;
    expect(feed.issuers.find((i) => i.id === "nuevo")!.popularity).toBe(UNRANKED);
    expect([...feed.issuers].sort(byPopularity).map((i) => i.id)).toEqual(["bna", "galicia", "brubank", "nuevo"]);
  });
});

describe("freshness", () => {
  const feed = { generatedAt: "2026-11-01T09:00:00-03:00", staleAfter: "2026-11-04T09:00:00-03:00" };
  const at = (h: number) => new Date(Date.parse(feed.generatedAt) + h * 3600_000);

  it("figures until 72 h, none after", () => {
    expect(freshness(feed, at(71)).stale).toBe(false);
    expect(freshness(feed, at(72)).stale).toBe(true);
    expect(freshness(feed, at(200)).stale).toBe(true);
  });

  it("an earlier staleAfter from the feed wins; a later one doesn't stretch the 72 h", () => {
    expect(freshness({ ...feed, staleAfter: "2026-11-02T09:00:00-03:00" }, at(25)).stale).toBe(true);
    expect(freshness({ ...feed, staleAfter: "2026-12-01T09:00:00-03:00" }, at(73)).stale).toBe(true);
  });

  it("an expired or branch-only promo is never showable", () => {
    const p = sanitizePromo(base)!;
    expect(showable(p, "2026-11-30")).toBe(true);
    expect(showable(p, "2026-12-01")).toBe(false);
    expect(showable({ ...p, channels: ["sucursal"] }, "2026-11-02")).toBe(false);
  });
});

describe("the feed on the phone", () => {
  const fetchMock = jest.fn();
  // Relative to the snapshot the build carries (refreshed before each release), so a newer one doesn't break these.
  const NEWER = new Date(Date.parse(BUNDLED_SNAPSHOT.generatedAt) + 24 * 3600_000).toISOString();
  const OLDER = new Date(Date.parse(BUNDLED_SNAPSHOT.generatedAt) - 12 * 24 * 3600_000).toISOString();
  const fresh = (generatedAt: string): PromoFeed => ({ ...BUNDLED_SNAPSHOT, generatedAt, staleAfter: new Date(Date.parse(generatedAt) + 72 * 3600_000).toISOString() });
  const ok = (body: unknown, etag = '"v2"') => ({ ok: true, status: 200, headers: { get: (h: string) => (h.toLowerCase() === "etag" ? etag : null) }, json: async () => body, text: async () => JSON.stringify(body) });

  beforeEach(async () => {
    await AsyncStorage.clear();
    resetPromoFeed();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it("starts from the bundled snapshot", async () => {
    await restorePromoFeed();
    expect(getPromoFeed()).toMatchObject({ source: "snapshot", checkedAt: 0 });
    expect(getPromoFeed().feed.promos.length).toBe(BUNDLED_SNAPSHOT.promos.length);
  });

  it("uses a saved feed newer than the snapshot, but not an older one", async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify({ feed: fresh(NEWER), etag: '"v1"', checkedAt: 5 }));
    await restorePromoFeed();
    expect(getPromoFeed()).toMatchObject({ source: "guardado", etag: '"v1"', checkedAt: 5 });

    resetPromoFeed();
    await AsyncStorage.setItem(KEY, JSON.stringify({ feed: fresh(OLDER), checkedAt: 5 }));
    await restorePromoFeed();
    expect(getPromoFeed().source).toBe("snapshot");
  });

  it("downloads, keeps the ETag and saves it; asks again only after 6 h, with If-None-Match", async () => {
    fetchMock.mockResolvedValueOnce(ok(fresh(NEWER)));
    await refreshPromoFeed({ now: 1_000 });
    expect(fetchMock).toHaveBeenCalledWith(FEED_URL, expect.objectContaining({ headers: { Accept: "application/json" } }));
    expect(getPromoFeed()).toMatchObject({ source: "red", etag: '"v2"' });
    expect(JSON.parse((await AsyncStorage.getItem(KEY))!).etag).toBe('"v2"');

    const checked = getPromoFeed().checkedAt;
    await refreshPromoFeed({ now: checked + 60_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce({ ok: false, status: 304, headers: { get: () => null }, json: async () => null });
    await refreshPromoFeed({ now: checked + FEED_TTL_MS + 1 });
    expect(fetchMock).toHaveBeenLastCalledWith(FEED_URL, expect.objectContaining({ headers: { Accept: "application/json", "If-None-Match": '"v2"' } }));
    expect(getPromoFeed().checkedAt).toBeGreaterThanOrEqual(checked);
    expect(getPromoFeed().feed.generatedAt).toBe(NEWER);
  });

  it("refuses a feed far bigger than ours before parsing it", async () => {
    await restorePromoFeed();
    fetchMock.mockResolvedValueOnce({ ...ok(fresh(NEWER)), headers: { get: (h: string) => (h.toLowerCase() === "content-length" ? "50000000" : null) } });
    await refreshPromoFeed({ force: true });
    expect(getPromoFeed().source).toBe("snapshot");
  });

  it("keeps what it has when the download fails, is invalid or older", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await refreshPromoFeed({ force: true });
    expect(getPromoFeed().source).toBe("snapshot");

    fetchMock.mockResolvedValueOnce(ok({ schema: 7 }));
    await refreshPromoFeed({ force: true });
    expect(getPromoFeed().source).toBe("snapshot");

    fetchMock.mockResolvedValueOnce(ok(fresh(OLDER)));
    await refreshPromoFeed({ force: true });
    expect(getPromoFeed().feed.generatedAt).toBe(BUNDLED_SNAPSHOT.generatedAt);
  });

  it("concurrent refreshes share one request", async () => {
    fetchMock.mockResolvedValueOnce(ok(fresh(NEWER)));
    await Promise.all([refreshPromoFeed({ force: true }), refreshPromoFeed({ force: true })]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("local promo marks", () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    resetPromoLocal();
  });

  it("remembers a report across launches", async () => {
    reportPromo("dia-modo-vie-sab");
    reportPromo("dia-modo-vie-sab");
    expect(getPromoLocal().reported).toEqual(["dia-modo-vie-sab"]);
    await new Promise((r) => setTimeout(r, 0));
    resetPromoLocal();
    await restorePromoLocal();
    expect(getPromoLocal().reported).toEqual(["dia-modo-vie-sab"]);
  });

  it("sanitizes what it reads", () => {
    expect(sanitizeLocal({ reported: ["a", 3], riskShown: "x", reminder: { date: "mañana", title: "t", body: "b", url: "/compras" } })).toEqual({ reported: ["a"], riskShown: [] });
    expect(sanitizeLocal(null)).toEqual({ reported: [], riskShown: [] });
  });
});

describe("the snapshot shipped in the app (exported from the pipeline)", () => {
  it("passes the app's own checks almost whole", () => {
    const feed = sanitizeFeed(published)!;
    expect(feed).not.toBeNull();
    expect(feed.promos.length).toBeGreaterThan(published.promos.length * 0.9);
    expect(feed.issuers.length).toBe(published.issuers.length);
  });
});
