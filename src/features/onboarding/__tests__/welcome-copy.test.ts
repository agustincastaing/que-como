// The welcome only promises what the app does: every chain it names is one we price, and no other.

import { STORES } from "@/lib/stores";
import { chainsPhrase, PROOF_POINTS } from "../welcome-copy";

describe("welcome proof points", () => {
  it("names every chain we price, in our order, with short names", () => {
    expect(chainsPhrase()).toBe("Coto, Carrefour, Día, Jumbo, Disco, Vea, ChangoMás y La Anónima");
    for (const s of STORES) expect(chainsPhrase()).toContain(s.name.replace(/\s+Digital$/, ""));
  });

  it("joins short lists in Spanish", () => {
    expect(chainsPhrase([{ name: "Coto Digital" }])).toBe("Coto");
    expect(chainsPhrase([{ name: "Coto Digital" }, { name: "Día" }])).toBe("Coto y Día");
    expect(chainsPhrase([])).toBe("");
  });

  it("three facts: prices, the bank's day, Sin TACC", () => {
    expect(PROOF_POINTS.map((p) => p.icon)).toEqual(["store", "promo", "tacc"]);
    expect(PROOF_POINTS[0].text).toBe(`Precios reales de ${chainsPhrase()}.`);
    for (const p of PROOF_POINTS) expect(p.text).not.toMatch(/!/);
  });
});
