import { alertBody, artDay, computeEstimates, judgeStore, median, packPrice, shouldAlert, type LineSample } from "../src/salud/check";

const ok = (id: string, ratio = 1, estimate = 1000): LineSample => ({ ingredientId: id, status: "ok", product: `Producto ${id}`, cost: estimate * ratio, covers: 1000, packPrice: estimate * ratio, estimate, ratio });
const miss = (id: string): LineSample => ({ ingredientId: id, status: "not-found", estimate: 1000 });
const fail = (id: string): LineSample => ({ ingredientId: id, status: "error", estimate: 1000 });
const IDS = ["leche", "arroz", "huevos", "fideos", "harina", "pure"];

describe("judgeStore", () => {
  it("a store answering sane prices is fine, even with one line missing or one odd price", () => {
    expect(judgeStore("dia", IDS.map((id) => ok(id))).ok).toBe(true);
    expect(judgeStore("dia", [miss("leche"), fail("arroz"), ...IDS.slice(2).map((id) => ok(id))]).ok).toBe(true);
    expect(judgeStore("dia", [ok("leche", 7), ...IDS.slice(1).map((id) => ok(id))]).ok).toBe(true);
  });

  it("most requests failing is requests-fail, with the error in the sample", () => {
    const c = judgeStore("coto", [...IDS.slice(0, 4).map(fail), ok("harina"), ok("pure")], "HTTP 403");
    expect(c).toMatchObject({ ok: false, problem: "requests-fail", errored: 4 });
    expect(c.sample).toContain("HTTP 403");
  });

  it("most lines without a product is not-found", () => {
    expect(judgeStore("vea", [...IDS.slice(0, 4).map(miss), ok("harina"), ok("pure")])).toMatchObject({ ok: false, problem: "not-found", notFound: 4 });
  });

  it("a price of 0 or NaN breaks the store on its own", () => {
    expect(judgeStore("jumbo", [{ ...ok("leche"), cost: 0 }, ...IDS.slice(1).map((id) => ok(id))]).problem).toBe("zero-price");
    expect(judgeStore("jumbo", [{ ...ok("leche"), packPrice: Number.NaN }, ...IDS.slice(1).map((id) => ok(id))]).problem).toBe("zero-price");
  });

  it("two prices out of 0.2×–5× of the estimate is absurd-price, naming the worst", () => {
    const c = judgeStore("carrefour", [ok("leche", 0.1), ok("arroz", 12), ...IDS.slice(2).map((id) => ok(id))]);
    expect(c).toMatchObject({ ok: false, problem: "absurd-price" });
    expect(c.sample).toContain("arroz");
  });
});

describe("packPrice", () => {
  it("is one catalog pack, without the over-buying of pack rounding", () => {
    expect(packPrice(3000, 2000, 1000)).toBe(1500); // two packs bought
    expect(packPrice(800, 400, 1000)).toBe(1600); // a smaller pack, priced per kilo
    expect(packPrice(500, 100, 1000)).toBe(1000); // tiny packs count as half a pack at most
  });
});

describe("computeEstimates", () => {
  const item = (id: string, samples: number[], previous = 1000, bundled = 1000) => ({ id, bundled, previous, samples });

  it("takes the median across stores, rounded to $10", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    const r = computeEstimates([item("a", [1100, 1180, 1300])]);
    expect(r.prices.a).toBe(1180);
    expect(r.changes).toEqual([{ id: "a", from: 1000, to: 1180, raw: 1180, stores: 3, clamped: false }]);
  });

  it("needs two stores; with fewer the previous value stays", () => {
    const r = computeEstimates([item("a", [1500]), item("b", [1100, 1100]), item("c", [1100, 1100]), item("d", [1100, 1100])]);
    expect(r.prices.a).toBe(1000);
    expect(r.failed).toEqual([{ id: "a", stores: 1 }]);
    expect(r.publish).toBe(true);
  });

  it("clamps a move to ±35 % of the previous value", () => {
    const r = computeEstimates([item("up", [2000, 2100]), item("down", [500, 520])]);
    expect(r.prices).toEqual({ up: 1350, down: 650 });
    expect(r.changes.every((c) => c.clamped)).toBe(true);
  });

  it("ignores samples out of band against the previous value (a wrong product)", () => {
    const r = computeEstimates([item("a", [1050, 1100, 9000])]);
    expect(r.prices.a).toBe(1080);
    expect(computeEstimates([item("a", [1050, 9000])]).failed).toHaveLength(1);
  });

  it("never leaves the band the app accepts against the bundled value", () => {
    // Already 4.8× the bundled price: +35 % would be 6.5×, the app would drop it.
    expect(computeEstimates([item("a", [7000, 7000], 4800, 1000)]).prices.a).toBe(5000);
  });

  it("doesn't publish when more than 30 % of the ingredients have no data, and says why", () => {
    const r = computeEstimates([item("a", []), item("b", [1]), item("c", [1100, 1100]), item("d", [1100, 1100])]);
    expect(r.publish).toBe(false);
    expect(r.problem).toContain("2 de 4");
  });
});

describe("alert", () => {
  const healthy = judgeStore("dia", IDS.map((id) => ok(id)));
  const broken = judgeStore("coto", IDS.map(fail), "HTTP 503");

  it("carries only what is broken, and nothing when all is fine", () => {
    expect(alertBody("2026-12-21", [healthy], null)).toBeNull();
    expect(alertBody("2026-12-21", [healthy, broken], null)).toEqual({ day: "2026-12-21", stores: [{ id: "coto", problem: "requests-fail", sample: broken.sample }], estimates: null });
    expect(alertBody("2026-12-21", [healthy], "no se publicó")).toEqual({ day: "2026-12-21", stores: [], estimates: "no se publicó" });
  });

  it("goes once per day, every day while it stays broken", () => {
    const body = alertBody("2026-12-21", [broken], null);
    expect(shouldAlert(body, null)).toBe(true);
    expect(shouldAlert(body, "2026-12-21")).toBe(false);
    expect(shouldAlert(body, "2026-12-20")).toBe(true);
    expect(shouldAlert(null, null)).toBe(false);
  });

  it("the day is Argentina's", () => {
    expect(artDay(new Date("2026-12-22T02:30:00Z"))).toBe("2026-12-21");
    expect(artDay(new Date("2026-12-22T03:30:00Z"))).toBe("2026-12-22");
  });
});
