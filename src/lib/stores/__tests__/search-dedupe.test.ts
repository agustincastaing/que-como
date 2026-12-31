// searchStore shares one request between callers asking for the same search at once.
import { isPriceOld, rememberChosenProduct, searchStore } from "@/lib/stores";
import { REQUEST_TIMEOUT_MS } from "@/lib/stores/util";

const cotoBody = (sku: string) =>
  JSON.stringify({
    response: { results: [{ value: "Leche entera 1 L", data: { id: "p1", sku_id: sku, url: "x", product_list_price: 1000, price: [{ store: "200", listPrice: 1000, formatPrice: 1000 }] } }] },
  });

describe("searchStore in-flight dedupe", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it("two concurrent identical searches make one request and get the same answer", async () => {
    const fetchMock = jest.fn(async () => new Response(cotoBody("s1"), { status: 200 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const [a, b] = await Promise.all([searchStore("coto", "leche dedupe", { limit: 16 }), searchStore("coto", "leche dedupe", { limit: 16 })]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(a[0].skuId).toBe("s1");
  });

  it("a failure reaches every caller and is not remembered: the next call asks again", async () => {
    const failing = jest.fn(async () => new Response("nope", { status: 503, statusText: "Unavailable" }));
    global.fetch = failing as unknown as typeof fetch;
    const results = await Promise.allSettled([searchStore("coto", "leche falla"), searchStore("coto", "leche falla")]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(failing).toHaveBeenCalledTimes(1);

    const ok = jest.fn(async () => new Response(cotoBody("s2"), { status: 200 }));
    global.fetch = ok as unknown as typeof fetch;
    const again = await searchStore("coto", "leche falla");
    expect(ok).toHaveBeenCalledTimes(1);
    expect(again[0].skuId).toBe("s2");
  });

  it("an answer from before the 06:00 repricing (Argentina) doesn't come back as today's price", async () => {
    const now = jest.spyOn(Date, "now");
    const fetchMock = jest.fn(async () => new Response(cotoBody("s4"), { status: 200 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      now.mockReturnValue(Date.UTC(2027, 0, 15, 8, 30)); // 05:30
      await searchStore("coto", "leche de anoche");
      await searchStore("coto", "leche de anoche");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      now.mockReturnValue(Date.UTC(2027, 0, 15, 9, 1)); // 06:01
      await searchStore("coto", "leche de anoche");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });

  it("a product picked by hand last night is asked again after 06:00", async () => {
    const now = jest.spyOn(Date, "now");
    global.fetch = jest.fn(async () => new Response(cotoBody("s5"), { status: 200 })) as unknown as typeof fetch;
    try {
      now.mockReturnValue(Date.UTC(2027, 0, 15, 2)); // 23:00
      const [picked] = await searchStore("coto", "leche elegida");
      rememberChosenProduct(picked);
      expect(isPriceOld("coto", "s5")).toBe(false);
      now.mockReturnValue(Date.UTC(2027, 0, 15, 11)); // 08:00
      expect(isPriceOld("coto", "s5")).toBe(true);
      await searchStore("coto", "leche elegida");
      expect(isPriceOld("coto", "s5")).toBe(false);
    } finally {
      now.mockRestore();
    }
  });

  // Prices stuck on «Cargando precio» until a relaunch (persona test, 2026-11-01): one plausible cause is
  // a request the platform's fetch never ends despite the abort. The shared search held it forever.
  it("a request that never ends, even when aborted, fails at the deadline and frees the search for the next call", async () => {
    jest.useFakeTimers();
    try {
      const hung = jest.fn(() => new Promise<Response>(() => {}));
      global.fetch = hung as unknown as typeof fetch;
      const first = searchStore("coto", "leche colgada").then(
        () => "ok",
        (e: Error) => e.message,
      );
      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      expect(await first).toMatch(/^timeout/);

      const ok = jest.fn(async () => new Response(cotoBody("s3"), { status: 200 }));
      global.fetch = ok as unknown as typeof fetch;
      const again = await searchStore("coto", "leche colgada");
      expect(ok).toHaveBeenCalledTimes(1);
      expect(again[0].skuId).toBe("s3");
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("searchVtex region lookup", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it("a failed lookup is not asked again for every search, and not remembered for a day either", async () => {
    const { searchVtex } = require("../vtex") as typeof import("../vtex");
    const t0 = Date.now();
    const clock = jest.spyOn(Date, "now").mockReturnValue(t0);
    const searched: string[] = [];
    let regionCalls = 0;
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/regions")) {
        regionCalls++;
        if (regionCalls === 1) throw new Error("timeout");
        return new Response(JSON.stringify([{ id: "region-1" }]), { status: 200 });
      }
      searched.push(url);
      return new Response(JSON.stringify({ products: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    const regionOf = (i: number) => new URL(searched[i]).searchParams.get("regionId");

    // The lookup fails: this search and the ones right after go out without a region, without asking again.
    await searchVtex("carrefour", "leche", { postalCode: "1414" });
    await searchVtex("carrefour", "pan", { postalCode: "1414" });
    expect(regionCalls).toBe(1);
    expect([regionOf(0), regionOf(1)]).toEqual([null, null]);

    // A few minutes later it is asked again, and the answer is kept.
    clock.mockReturnValue(t0 + 6 * 60_000);
    await searchVtex("carrefour", "leche", { postalCode: "1414" });
    await searchVtex("carrefour", "pan", { postalCode: "1414" });
    expect(regionCalls).toBe(2);
    expect([regionOf(2), regionOf(3)]).toEqual(["region-1", "region-1"]);
  });
});
