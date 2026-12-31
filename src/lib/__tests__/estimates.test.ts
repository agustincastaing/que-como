import AsyncStorage from "@react-native-async-storage/async-storage";
import { estimateLineCost } from "@/lib/cart";
import { ingredientsById } from "@/lib/catalog";
import { cheapestPlanCost } from "@/lib/derive";
import { applyEstimates, estPrice, sanitizeEstimates } from "@/lib/estimates";
import { ESTIMATES_MAX_AGE_MS, ESTIMATES_TTL_MS, ESTIMATES_URL, refreshEstimates, resetEstimates, restoreEstimates } from "@/lib/estimates-feed";
import { packFor } from "@/lib/planner";
import type { Profile } from "@/lib/types";

const KEY = "que-como:estimates";
const arroz = ingredientsById.get("arroz")!;
const leche = ingredientsById.get("leche")!;
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const feed = (prices: Record<string, unknown>, generatedAt = daysAgo(3)) => ({ schema: 1, generatedAt, prices });

describe("sanitizeEstimates", () => {
  it("refuses another schema, no date or no prices", () => {
    expect(sanitizeEstimates({ ...feed({}), schema: 2 }, ingredientsById)).toBeNull();
    expect(sanitizeEstimates({ ...feed({}), generatedAt: "el lunes" }, ingredientsById)).toBeNull();
    expect(sanitizeEstimates({ ...feed({}), prices: [1, 2] }, ingredientsById)).toBeNull();
    expect(sanitizeEstimates("hola", ingredientsById)).toBeNull();
  });

  it("drops unknown ids, non-positive or non-numeric values and values out of band, and keeps the rest", () => {
    const raw = feed({
      arroz: arroz.estPriceArs * 1.3,
      leche: -5,
      "ingrediente-nuevo": 1000,
      "fideos-spaghetti": "1500",
      huevos: 0,
      papa: Number.NaN,
      tomate: ingredientsById.get("tomate")!.estPriceArs * 6,
      "harina-000": ingredientsById.get("harina-000")!.estPriceArs * 0.1,
    });
    expect(sanitizeEstimates(raw, ingredientsById)?.prices).toEqual({ arroz: arroz.estPriceArs * 1.3 });
  });
});

describe("estPrice", () => {
  afterEach(() => applyEstimates(null));

  it("prefers the feed's price and falls back to the bundled one for anything it doesn't carry", () => {
    expect(estPrice(arroz)).toBe(arroz.estPriceArs);
    applyEstimates({ prices: { arroz: 4321 } });
    expect(estPrice(arroz)).toBe(4321);
    expect(estPrice(leche)).toBe(leche.estPriceArs);
    applyEstimates(null);
    expect(estPrice(arroz)).toBe(arroz.estPriceArs);
  });

  it("is what the planner and the cart price a line with", () => {
    applyEstimates({ prices: { arroz: 4000 } });
    expect(packFor(arroz.pack.size * 2, arroz).estCost).toBe(8000);
    expect(estimateLineCost("arroz", arroz.pack.size)).toBe(4000);
  });

  it("a new feed is never hidden by the cached cheapest plan of the day", () => {
    const profile: Profile = { adults: 2, kids: 0, budgetWeekly: 0, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
    const before = cheapestPlanCost(profile);
    applyEstimates({ prices: Object.fromEntries([...ingredientsById.values()].map((i) => [i.id, i.estPriceArs * 2])) });
    expect(cheapestPlanCost(profile)).toBeGreaterThan(before * 1.5);
  });
});

describe("the estimates feed on the phone", () => {
  const fetchMock = jest.fn();
  const ok = (body: unknown, etag = '"e2"') => ({ ok: true, status: 200, headers: { get: (h: string) => (h.toLowerCase() === "etag" ? etag : null) }, text: async () => JSON.stringify(body) });

  beforeEach(async () => {
    await AsyncStorage.clear();
    resetEstimates();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    resetEstimates();
  });

  it("without a saved feed, the bundled prices", async () => {
    await restoreEstimates();
    expect(estPrice(arroz)).toBe(arroz.estPriceArs);
  });

  it("uses a saved feed at launch; a corrupt one is dropped", async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify({ feed: feed({ arroz: 3000 }), etag: '"e1"', checkedAt: 5 }));
    await restoreEstimates();
    expect(estPrice(arroz)).toBe(3000);

    resetEstimates();
    await AsyncStorage.setItem(KEY, "{roto");
    await restoreEstimates();
    expect(estPrice(arroz)).toBe(arroz.estPriceArs);
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });

  it("a saved feed nobody renewed for weeks gives way to the bundled prices", async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify({ feed: feed({ arroz: 3000 }, daysAgo(ESTIMATES_MAX_AGE_MS / 86_400_000 + 1)), checkedAt: 5 }));
    await restoreEstimates();
    expect(estPrice(arroz)).toBe(arroz.estPriceArs);
  });

  it("a feed dated ahead of time is refused: it would outlive the ones after it", async () => {
    fetchMock.mockResolvedValueOnce(ok(feed({ arroz: 3000 }, daysAgo(-3))));
    await refreshEstimates({ now: 1_000 });
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });

  it("downloads it for the next launch (nothing on screen changes price), asks again only after 24 h, with If-None-Match", async () => {
    fetchMock.mockResolvedValueOnce(ok(feed({ arroz: 3000 })));
    await refreshEstimates({ now: 1_000 });
    expect(fetchMock).toHaveBeenCalledWith(ESTIMATES_URL, expect.objectContaining({ headers: { Accept: "application/json" } }));
    expect(estPrice(arroz)).toBe(arroz.estPriceArs);
    const saved = JSON.parse((await AsyncStorage.getItem(KEY))!);
    expect(saved).toMatchObject({ etag: '"e2"', feed: { prices: { arroz: 3000 } } });

    await refreshEstimates({ now: saved.checkedAt + 3600_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce({ ok: false, status: 304, headers: { get: () => null }, text: async () => "" });
    await refreshEstimates({ now: saved.checkedAt + ESTIMATES_TTL_MS + 1 });
    expect(fetchMock).toHaveBeenLastCalledWith(ESTIMATES_URL, expect.objectContaining({ headers: { Accept: "application/json", "If-None-Match": '"e2"' } }));

    // The next launch.
    resetEstimates();
    await restoreEstimates();
    expect(estPrice(arroz)).toBe(3000);
  });

  it("keeps what it has when the download fails, is invalid or older", async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify({ feed: feed({ arroz: 3000 }), checkedAt: 0 }));
    let t = 0;
    const attempt = () => refreshEstimates({ now: (t += ESTIMATES_TTL_MS) });

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await attempt();
    expect(estPrice(arroz)).toBe(3000);

    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, headers: { get: () => null }, text: async () => "" });
    await attempt();
    fetchMock.mockResolvedValueOnce(ok({ schema: 9 }));
    await attempt();
    fetchMock.mockResolvedValueOnce(ok(feed({ arroz: 3500 }, daysAgo(30))));
    await attempt();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(estPrice(arroz)).toBe(3000);
  });
});
