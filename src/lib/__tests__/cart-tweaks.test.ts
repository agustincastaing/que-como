import type { CartTweaks } from "@/lib/app-state";
import { choiceKey, tweakAtHome, tweakChoice, tweakHave, tweakNeeded } from "@/lib/cart-tweaks";

const NOW = new Date(2026, 10, 2, 10);
const base: CartTweaks = { pantry: {}, productChoice: {}, qtyOverride: { arroz: 500 } };

describe("cart tweaks", () => {
  it("ticks and unticks 'ya lo tengo'", () => {
    const had = tweakHave(base, "arroz", true, NOW);
    expect(had.pantry).toEqual({ arroz: { since: "2026-11-02" } });
    expect(tweakHave(had, "arroz", false, NOW).pantry).toEqual({});
  });

  it("an amount at home drops the amount asked for by hand", () => {
    const t = tweakAtHome(base, "arroz", 200, NOW);
    expect(t.pantry.arroz?.since).toBe("2026-11-02");
    expect(t.qtyOverride).toEqual({});
  });

  it("product choices are per store, and null clears them", () => {
    const t = tweakChoice(base, "coto", "arroz", "sku-1");
    expect(t.productChoice).toEqual({ [choiceKey("coto", "arroz")]: "sku-1" });
    expect(tweakChoice(t, "coto", "arroz", null).productChoice).toEqual({});
  });

  it("amounts to buy set and clear", () => {
    expect(tweakNeeded(base, "fideos", 1000).qtyOverride).toEqual({ arroz: 500, fideos: 1000 });
    expect(tweakNeeded(base, "arroz", null).qtyOverride).toEqual({});
  });
});
