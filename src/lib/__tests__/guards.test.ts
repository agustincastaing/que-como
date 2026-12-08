import { asArray, isDateString, isIsoDay, isRecord, listOf, oneOf } from "@/lib/guards";
import { fold, slugify } from "@/lib/text";

describe("guards", () => {
  it("isRecord takes plain objects only", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord("x")).toBe(false);
  });

  it("dates and days", () => {
    expect(isDateString("2026-11-01T12:00:00-03:00")).toBe(true);
    expect(isDateString("ayer")).toBe(false);
    expect(isDateString(3)).toBe(false);
    expect(isIsoDay("2026-11-01")).toBe(true);
    expect(isIsoDay("2026-11-01T12:00:00")).toBe(false);
    expect(isIsoDay("2026-13-45")).toBe(false);
  });

  it("oneOf narrows to a fixed list", () => {
    const isMeal = oneOf(["almuerzo", "cena"] as const);
    expect(isMeal("cena")).toBe(true);
    expect(isMeal("desayuno")).toBe(false);
    expect(isMeal(1)).toBe(false);
  });

  it("listOf keeps the valid items once; asArray only checks the array", () => {
    const isMeal = oneOf(["almuerzo", "cena"] as const);
    expect(listOf(["cena", "x", "cena", "almuerzo"], isMeal)).toEqual(["cena", "almuerzo"]);
    expect(listOf("cena", isMeal)).toEqual([]);
    expect(asArray([1, 1])).toEqual([1, 1]);
    expect(asArray({ length: 1 })).toEqual([]);
  });
});

describe("text", () => {
  it("fold drops case and accents", () => {
    expect(fold("Ñoquis de CALABAZA, Jamón")).toBe("noquis de calabaza, jamon");
  });

  it("slugify", () => {
    expect(slugify("Pechuga de Pollo  (x kg)")).toBe("pechuga-de-pollo-x-kg");
    expect(slugify("Ñoquis de papa – caseros")).toBe("noquis-de-papa-caseros");
  });
});
