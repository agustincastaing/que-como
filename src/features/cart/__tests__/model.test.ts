import type { ResolvedLine } from "@/lib/cart-client";
import { listAsText } from "@/lib/cart-client";
import { estimateFor } from "@/lib/derive";
import { generatePlan } from "@/lib/planner";
import { catalog } from "@/lib/catalog";
import type { Profile } from "@/lib/types";
import { buildLines, cleanName, discountNote, displayName, promoLabel } from "../model";

const profile: Profile = {
  adults: 2,
  kids: 0,
  budgetWeekly: 60_000,
  diet: "omnivoro",
  avoidAllergens: [],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["cena"],
  days: 3,
  leftovers: false,
  store: "coto",
};

describe("displayName: what a row shows is what the shared list says (device review bug 3)", () => {
  const estimate = estimateFor(generatePlan(profile, catalog, { seed: 7, startDate: new Date(2026, 10, 2, 12) }));
  const [a, b, c] = estimate;
  const raw = "PATA MUSLO CON PIEL X KG CONGELADOS";
  const lines: ResolvedLine[] = [
    { ingredientId: a.ingredientId, needed: a.needed, status: "ok", product: { name: raw } as ResolvedLine["product"], qty: 1, cost: 100 },
    { ingredientId: b.ingredientId, needed: b.needed, status: "error", estCost: 50 },
  ];
  const display = buildLines(estimate, { store: "coto", lines, total: 100, estimatedTotal: 50, handoff: { kind: "list", items: [] }, fetchedAt: "" });

  it("uses the cleaned store name for a priced line, our ingredient name otherwise", () => {
    expect(displayName(display[0])).toBe(cleanName(raw));
    expect(displayName(display[0])).not.toBe(raw);
    expect(displayName(display[1])).toBe(display[1].name);
    expect(displayName(display.find((l) => l.ingredientId === c.ingredientId)!)).toBe(display.find((l) => l.ingredientId === c.ingredientId)!.name);
  });

  it("the shared text carries the cleaned name", () => {
    const text = listAsText("Coto Digital", [{ label: "Carnicería", items: [{ name: displayName(display[0]), detail: "" }] }], 100, (n) => `$ ${n}`);
    expect(text).toContain(`- ${cleanName(raw)}`);
    expect(text).not.toContain(raw);
  });
});

describe("cleanName: what the store leaves at the end", () => {
  it("drops stray punctuation", () => {
    expect(cleanName("Tomate Perit .")).toBe("Tomate Perit");
    expect(cleanName("Cebolla x kg ,")).toBe("Cebolla");
    expect(cleanName("Leche entera La Serenísima 1 L .")).toBe(cleanName("Leche entera La Serenísima 1 L"));
  });
});

describe("cleanName: units as we write them", () => {
  it("writes Coto's «Grm» as g and keeps the size in the name (the pack line can't read it yet)", () => {
    expect(cleanName("Lentejas Secas Remojada Arcor 300 Grm")).toBe("Lentejas Secas Remojada Arcor 300 g");
    expect(cleanName("POLENTA INSTANTANEA PRESTO PRONTA PAQ 730 GRM")).toBe("Polenta Instantanea Presto Pronta Paq 730 g");
    expect(cleanName("Garbanzos 340Grm")).toBe("Garbanzos 340 g");
  });

  it("still drops a size the pack line already shows", () => {
    expect(cleanName("Arroz largo fino 1 kg")).toBe("Arroz largo fino");
    expect(cleanName("Queso rallado 150 gr")).toBe("Queso rallado");
  });

  it("leaves words that only start like a unit alone", () => {
    expect(cleanName("Arroz 2 Granos de oro")).toBe("Arroz 2 Granos de oro");
  });
});

describe("promoLabel and discountNote: the store's discount, said our way", () => {
  const ars = (n: number) => `$ ${Math.round(n).toLocaleString("es-AR")}`;

  it("spells out «Dto» and spaces the percent", () => {
    expect(promoLabel("25%Dto")).toBe("25 % de descuento");
    expect(promoLabel("Dto 25%")).toBe("25 % de descuento");
    expect(promoLabel("20 % dto.")).toBe("20 % de descuento");
    expect(promoLabel("2do al 70%")).toBe("2do al 70 %");
    expect(promoLabel("3x2")).toBe("3x2");
  });

  it("the detail sheet's note", () => {
    expect(discountNote({ promo: "25%Dto", price: 1320, listPrice: 1761 }, 1, ars)).toBe(`25 % de descuento, antes ${ars(1761)}`);
    expect(discountNote({ promo: null, price: 750, listPrice: 1000 }, 2, ars)).toBe(`25 % de descuento, antes ${ars(2000)}`);
    expect(discountNote({ promo: "PROMO-Mi CRF -mfl-1-26", price: 1000, listPrice: 1000 }, 1, ars)).toBe("");
  });
});

it("sentProducts: two ingredients on the same product are one entry, with both amounts", () => {
  const { sentProducts } = require("../model");
  const l = (ingredientId: string, qty: number) => ({ ingredientId, name: ingredientId, resolved: { status: "ok", qty, product: { skuId: "7", name: "Lentejas 300 g" } } });
  expect(sentProducts([l("lentejas", 1), l("lentejas-lata", 2)])).toEqual([expect.objectContaining({ sku: "7", qty: 3 })]);
});

describe("needsTaccCheck: what a celiac household is told to confirm", () => {
  const { needsTaccCheck } = require("../model");
  const line = (ingredientId: string, category: string) => ({ ingredientId, category }) as never;
  const prod = (name: string) => ({ name }) as never;

  it("fresh cuts need no check, an embutido from the same counter does", () => {
    expect(needsTaccCheck(line("nalga", "carniceria"), prod("Nalga x kg"))).toBe(false);
    // Fresh counters also sell it prepared or frozen.
    expect(needsTaccCheck(line("merluza-filet", "pescaderia"), prod("Filet de merluza despinado x kg"))).toBe(false);
    expect(needsTaccCheck(line("merluza-filet", "pescaderia"), prod("Filet Merluza Croc. Hierbas X 1 Kg"))).toBe(true);
    expect(needsTaccCheck(line("merluza-filet", "pescaderia"), prod("Filet de merluza a la romana"))).toBe(true);
    expect(needsTaccCheck(line("bife-chorizo", "carniceria"), prod("Bife de chorizo x kg"))).toBe(false);
    expect(needsTaccCheck(line("pechuga-pollo", "carniceria"), prod("Supremas de Pollo Crispy"))).toBe(true);
    expect(needsTaccCheck(line("bondiola-cerdo", "carniceria"), prod("Bondiola De Cerdo Cocida Coto"))).toBe(true);
    expect(needsTaccCheck(line("papa", "verduleria"), Object.assign(prod("Papas rústicas") as object, { aisle: "Frescos › Comidas Elaboradas" }))).toBe(true);
    expect(needsTaccCheck(line("merluza-filet", "pescaderia"), Object.assign(prod("Filet de merluza x 500 g") as object, { aisle: "Congelados › Pescados" }))).toBe(true);
    expect(needsTaccCheck(line("chorizo-colorado", "carniceria"), prod("Chorizo colorado x 2 u"))).toBe(true);
    expect(needsTaccCheck(line("chorizo-colorado", "carniceria"), prod("Chorizo colorado sin TACC"))).toBe(false);
  });
});

it("cleanName: «Por Kg» goes whole, not leaving a «por» behind", () => {
  expect(cleanName("Cebolla Superior Por Kg")).toBe("Cebolla Superior");
  expect(cleanName("Perejil Por U")).toBe("Perejil");
});
