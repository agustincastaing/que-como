import { mapLimit, parseContent, round2, TtlCache, unitPriceFrom } from "@/lib/stores/util";

describe("parseContent", () => {
  it.each([
    ["Leche entera La Serenísima 1 L", { amount: 1000, unit: "ml" }],
    ["Arroz largo fino Gallo 500 g", { amount: 500, unit: "g" }],
    ["Huevo Color Grande 6 Ud.", { amount: 6, unit: "u" }],
    ["Jugo Cepita x 200 cc.", { amount: 200, unit: "ml" }],
    ["Agua mineral Pack 6 x 1,5 Lts", { amount: 9000, unit: "ml" }],
    ["Galletitas 3 x 100 g", { amount: 300, unit: "g" }],
    ["Queso cremoso 1,2 kg", { amount: 1200, unit: "g" }],
    ["Harina 000 Pureza 1kg", { amount: 1000, unit: "g" }],
    ["Yerba mate 1 Kilo", { amount: 1000, unit: "g" }],
    ["Atún al natural 170 grs", { amount: 170, unit: "g" }],
    ["Pan rallado 500gr.", { amount: 500, unit: "g" }],
    ["ACEITE DE GIRASOL 900 ML", { amount: 900, unit: "ml" }],
    ["Gaseosa 2.25 l", { amount: 2250, unit: "ml" }],
    ["Cerveza lata 473 cm3", { amount: 473, unit: "ml" }],
    ["Caldo de verdura 2 litros", { amount: 2000, unit: "ml" }],
    ["Polenta 500 gramos", { amount: 500, unit: "g" }],
  ])("%s", (name, expected) => {
    expect(parseContent(name)).toEqual(expected);
  });

  it("counts units when there is no weight or volume", () => {
    expect(parseContent("Huevos blancos x 12")).toEqual({ amount: 12, unit: "u" });
    expect(parseContent("Huevos colorados x12")).toEqual({ amount: 12, unit: "u" });
    expect(parseContent("Pan de hamburguesa 4 unidades")).toEqual({ amount: 4, unit: "u" });
    expect(parseContent("Tapas para empanadas 12 un")).toEqual({ amount: 12, unit: "u" });
  });

  it("prefers weight/volume over a count in the same name", () => {
    expect(parseContent("Huevos x 6 300 g")).toEqual({ amount: 300, unit: "g" });
  });

  it("uses the last size in the name", () => {
    expect(parseContent("Leche 1 L Promo 2 L")).toEqual({ amount: 2000, unit: "ml" });
  });

  it("returns null when the name says nothing about size", () => {
    expect(parseContent("Cebolla x kg")).toBeNull();
    expect(parseContent("Palta Hass")).toBeNull();
    expect(parseContent("")).toBeNull();
  });

  it("does not read a unit glued to a word", () => {
    // "lg" or "glaseado" must not count as grams.
    expect(parseContent("Donas glaseadas")).toBeNull();
  });
});

describe("unitPriceFrom", () => {
  it("per kg, per litre, or per unit", () => {
    expect(unitPriceFrom(1500, { amount: 500, unit: "g" })).toEqual({ unitPrice: 3000, unit: "kg" });
    expect(unitPriceFrom(1900, { amount: 1500, unit: "ml" })).toEqual({ unitPrice: 1266.67, unit: "l" });
    expect(unitPriceFrom(4300, { amount: 12, unit: "u" })).toEqual({ unitPrice: 4300, unit: "un" });
    expect(unitPriceFrom(999, null)).toEqual({ unitPrice: 999, unit: "un" });
  });
});

describe("small helpers", () => {
  it("round2", () => {
    expect(round2(1.005 * 1000)).toBe(1005);
    expect(round2(2.345678)).toBe(2.35);
  });

  it("TtlCache expires entries and evicts the oldest past max", () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(1_000);
    const c = new TtlCache<number>(100, 2);
    c.set("a", 1);
    c.set("b", 2);
    expect(c.get("a")).toBe(1);
    c.set("c", 3);
    expect(c.get("a")).toBeUndefined();
    expect(c.get("b")).toBe(2);
    now.mockReturnValue(1_101);
    expect(c.get("c")).toBeUndefined();
    now.mockRestore();
  });

  it("mapLimit keeps order and never exceeds the limit", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n, i) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, n));
      running--;
      return `${i}:${n}`;
    });
    expect(out).toEqual(["0:5", "1:1", "2:4", "3:2", "4:3"]);
    expect(peak).toBe(2);
    expect(await mapLimit([], 3, async () => 1)).toEqual([]);
  });
});

describe("parseContent: Coto's own unit spellings", () => {
  const { parseContent } = require("@/lib/stores/util");
  it.each([
    ["Polenta Instantanea Presto Pronta Paq 730 Grm", { amount: 730, unit: "g" }],
    ["Lentejas Secas Remojada INCA Lat 350 Grm", { amount: 350, unit: "g" }],
    ["Aceite Girasol Cocinero Bot 1.5 Ltr", { amount: 1500, unit: "ml" }],
    ["Vinagre De Alcohol Menoyo Bot 500 Cmq", { amount: 500, unit: "ml" }],
  ])("%s", (name, content) => {
    expect(parseContent(name)).toEqual(content);
  });
});
