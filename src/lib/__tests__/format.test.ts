import { dayLabel, formatArs, formatQty } from "@/lib/format";

// Intl puts a no-break space after the sign; compare on plain spaces.
const plain = (s: string) => s.replace(/\s/g, " ");

describe("formatArs", () => {
  it("pesos with thousands dots and no cents, rounded", () => {
    expect(plain(formatArs(1234.6))).toBe("$ 1.235");
    expect(plain(formatArs(1234567))).toBe("$ 1.234.567");
    expect(plain(formatArs(0))).toBe("$ 0");
    expect(plain(formatArs(0.4))).toBe("$ 0");
    expect(plain(formatArs(999.5))).toBe("$ 1.000");
  });
});

describe("formatQty", () => {
  it("grams and millilitres, rounded", () => {
    expect(formatQty(250.4, "g")).toBe("250 g");
    expect(formatQty(999.6, "ml")).toBe("1000 ml");
    expect(formatQty(0, "g")).toBe("0 g");
  });

  it("switches to kg / L from 1000, with up to two decimals and a decimal comma", () => {
    expect(formatQty(1000, "g")).toBe("1 kg");
    expect(formatQty(1500, "g")).toBe("1,5 kg");
    expect(formatQty(1234.5678, "g")).toBe("1,23 kg");
    expect(formatQty(2250, "ml")).toBe("2,25 L");
  });

  it("units round up to one decimal, with a decimal comma like kg and L", () => {
    expect(formatQty(3, "u")).toBe("3 u");
    expect(formatQty(2.34, "u")).toBe("2,4 u");
    expect(formatQty(2.3, "u")).toBe("2,3 u");
    expect(formatQty(1.5, "u")).toBe("1,5 u");
  });

  // 1 adult + 1 kid = 1.6 portions × 1.5 u = 2.4000000000000004 must not read "2,5 u".
  it("units are not inflated by floating point noise", () => {
    expect(formatQty(1.6 * 1.5, "u")).toBe("2,4 u");
  });
});

describe("dayLabel", () => {
  it("names the day from the plan start", () => {
    // 2026-11-02 is a Monday.
    expect(dayLabel("2026-11-02", 0)).toEqual({ name: "Lunes", date: "2 nov" });
    expect(dayLabel("2026-11-02", 5).name).toBe("Sábado");
    expect(dayLabel("2026-11-02", 6).name).toBe("Domingo");
    expect(dayLabel("2026-11-30", 1)).toEqual({ name: "Martes", date: "1 dic" });
  });
});
