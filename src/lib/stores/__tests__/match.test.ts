// Product matching is safety logic: for a celiac household a product whose name
// says it has gluten must never be picked, and trap products ("rebozado",
// "dulce de batata", canned tomato for fresh) must never stand in for the
// ingredient. Among relevant products the cheapest way to cover the need wins.

import { ingredientsById } from "@/lib/catalog";
import { norm, rankProducts, relevance, saysGlutenFree, unitsFor } from "@/lib/stores/match";
import type { StoreProduct } from "@/lib/stores/types";
import { parseContent } from "@/lib/stores/util";
import type { Ingredient } from "@/lib/types";

let nextId = 1;
/** A store product the way the adapters normalize it: content parsed from the name. */
function product(name: string, price: number, over: Partial<StoreProduct> = {}): StoreProduct {
  const id = String(nextId++);
  const weighable = over.weighable ?? false;
  return {
    store: "carrefour",
    productId: id,
    skuId: id,
    sellerId: "1",
    ean: null,
    name,
    brand: null,
    price,
    listPrice: price,
    unitPrice: price,
    unit: weighable ? "kg" : "un",
    cartUnitSize: 1,
    weighable,
    content: weighable ? null : parseContent(name),
    promo: null,
    available: true,
    image: null,
    url: `https://example.com/p/${id}`,
    aisle: null,
    ...over,
  };
}

const ing = (id: string): Ingredient => {
  const i = ingredientsById.get(id);
  if (!i) throw new Error(`missing ingredient ${id}`);
  return i;
};
const names = (ps: { product: StoreProduct }[]) => ps.map((p) => p.product.name);

describe("norm", () => {
  it("lowercases, strips accents and punctuation", () => {
    expect(norm("Sémola de Trigo, 500g.")).toBe("semola de trigo  500g ");
    expect(norm("Puré de Tomate")).toBe("pure de tomate");
  });
});

describe("saysGlutenFree", () => {
  it.each(["Fideos Spaghetti Sin TACC 500 g", "Galletitas de arroz SIN GLUTEN", "Pan rallado libre de gluten", "Premezcla Sin Tacc Arcor", "Polenta (sin tacc) 500 g"])("recognises %s", (name) => {
    expect(saysGlutenFree(name)).toBe(true);
  });

  it.each(["Fideos Spaghetti 500 g", "Harina de trigo 000", "Galletitas sin sal", "Sintacc", "Pan con gluten"])("does not claim gluten-free for %s", (name) => {
    expect(saysGlutenFree(name)).toBe(false);
  });
});

describe("rankProducts: celiac households", () => {
  const polenta = ing("polenta");
  const products = [
    product("Polenta con sémola de trigo 500 g", 700),
    product("Polenta instantánea Presto Pronta 500 g", 1300),
    product("Polenta de maíz Sin TACC 500 g", 1500),
    product("Polenta con avena 500 g", 650),
  ];

  it("without restrictions, the cheapest relevant product wins", () => {
    expect(rankProducts(polenta, 500, products, "polenta")[0].product.name).toBe("Polenta con avena 500 g");
  });

  it("never picks a product whose name says it has gluten", () => {
    const picks = rankProducts(polenta, 500, products, "polenta", ["gluten"]);
    expect(picks.length).toBeGreaterThan(0);
    for (const p of picks) expect(norm(p.product.name)).not.toMatch(/\b(trigo|semola|avena|cebada|centeno|malta|rebozad\w*|con gluten)\b/);
    expect(names(picks)).toEqual(expect.arrayContaining(["Polenta instantánea Presto Pronta 500 g", "Polenta de maíz Sin TACC 500 g"]));
  });

  it("a product that says Sin TACC is kept even if its name mentions a gluten word", () => {
    const picks = rankProducts(polenta, 500, [product("Polenta con avena libre de gluten 500 g", 900), product("Polenta con trigo 500 g", 600)], "polenta", ["gluten"]);
    expect(names(picks)).toEqual(["Polenta con avena libre de gluten 500 g"]);
  });

  it("rejects rebozados for a celiac household even when they'd be relevant", () => {
    const pechuga = ing("pechuga-pollo");
    const picks = rankProducts(
      pechuga,
      800,
      [product("Pechuga de pollo rebozada x kg", 6000, { weighable: true }), product("Pechuga de pollo x kg", 8600, { weighable: true })],
      "pechuga de pollo",
      ["gluten"],
    );
    expect(names(picks)).toEqual(["Pechuga de pollo x kg"]);
  });

  it("returns nothing rather than a gluten product when that's all there is", () => {
    expect(rankProducts(polenta, 500, [product("Polenta con sémola de trigo 500 g", 700)], "polenta", ["gluten"])).toEqual([]);
  });

  it("other allergens don't trigger the gluten filter", () => {
    expect(names(rankProducts(polenta, 500, [product("Polenta con trigo 500 g", 600)], "polenta", ["lacteos"]))).toEqual(["Polenta con trigo 500 g"]);
  });
});

describe("relevance: trap words and wrong products", () => {
  const cases: [string, string, string][] = [
    ["pechuga-pollo", "Pechuga de pollo rebozada x kg", "pechuga de pollo"],
    ["pechuga-pollo", "Milanesa de pechuga de pollo x kg", "pechuga de pollo"],
    ["pechuga-pollo", "Nuggets de pollo 400 g", "pechuga de pollo"],
    ["batata", "Dulce de batata 500 g", "batata"],
    ["batata", "Dce. batata Emeth 1 kg", "batata"],
    ["batata", "Batatas fritas congeladas 1 kg", "batata"],
    ["tomate", "Tomate perita en lata 400 g", "tomate"],
    ["tomate", "Tomate triturado 520 g", "tomate"],
    ["nalga", "Nalga de cerdo x kg", "nalga"],
    ["carne-picada", "Hamburguesas de carne picada x4", "carne picada comun"],
    ["leche", "Leche chocolatada 1 L", "leche entera 1 litro"],
    ["cebolla", "Cebolla morada x kg", "cebolla"],
    ["arroz", "Galletitas de arroz 100 g", "arroz largo fino 1 kg"],
    // The ingredient's own avoid list.
    ["limon", "Almohaditas Limon Lasfor 150 g", "limon"],
    ["limon", "Pez Limon Filet x kg", "limon"],
    ["perejil", "Perejil la Parmesana 25 g", "perejil fresco"],
    ["perejil", "Perejil deshidratado Alicante 25 g", "perejil fresco"],
    // Egg pasta: the dishes with dry pasta are planned for vegan households.
    ["fideos-spaghetti", "Fideos Al Huevo Don Felipe Nido Spaghetti 500 g", "fideos spaghetti 500 g"],
    ["fideos-tirabuzon", "Fideos Tirabuzón Al Huevo 500 g", "fideos tirabuzon 500 g"],
    // Breaded, and the name doesn't say it.
    ["pechuga-pollo", "Supremas Pollo X4 Granja Del Sol 360 Grm", "suprema de pollo"],
    ["pechuga-pollo", "Suprema Pollo SADIA 720 Gr", "suprema de pollo"],
    // Filled pasta, with egg.
    ["ricota", "Panzerottis de Ricota y Espinaca 500 g", "ricota"],
    // 2 kg to use 300 g.
    ["pechuga-pollo", "Suprema De Pollo Congelada 2 Kg", "suprema de pollo"],
    // Seen in carts on 2026-12-09.
    ["cebolla", "Cebolla Ahumada Locos X El Asado 60g", "cebolla x kg"],
    ["merluza-filet", "Filet Merluza Croc. Hierbas X 1 Kg Grangys", "filet de merluza"],
    ["merluza-filet", "Filet De Merluza Grangys Con Limón Y Pimienta 1 Kg", "filet de merluza"],
    ["quinoa", "Pasta Multicereal Con Quinoa Wakas 250 Gr", "quinoa"],
    ["quinoa", "Quinoa Pop Planty 50 g", "quinoa"],
    ["quinoa", "Harina de quinoa 250 g", "quinoa"],
    ["quinoa", "Quinoa Gallo Fácil Con Champiñones 240 G", "quinoa"],
    ["leche-coco", "Bombón Bon O Bon Crema De Coco 270 G", "crema de coco"],
    ["harina-000", "Harina leudante Blancaflor 1 kg.", "harina de trigo 000"],
    ["papa", "Papas A La Crema Coto", "papa x kg"],
    ["papa", "Papas Noisette Coto", "papa x kg"],
    // Meat in a dish a vegetarian home may be eating.
    ["ravioles-ricota", "Ravioles Jamón y Ricota Dia 500 Gr.", "ravioles de ricota"],
    ["ravioles-ricota", "Ravioles Aliada De Pollo Y Verdura 1 Kg", "ravioles de ricota"],
  ];

  it.each(cases)("%s never matches %s", (id, name, term) => {
    expect(relevance(ing(id), product(name, 1000, { weighable: / x kg$/.test(name) }), term)).toBe(0);
  });

  it("the fresh ones still match", () => {
    expect(relevance(ing("limon"), product("Limon x kg", 2000, { weighable: true }), "limon")).toBeGreaterThan(0.45);
    expect(relevance(ing("perejil"), product("Perejil atado", 1200), "perejil atado")).toBeGreaterThan(0.45);
  });

  it("fresh produce never comes from the seasonings", () => {
    const verdeo = (aisle: string) => relevance(ing("cebolla-verdeo"), product("Cebolla de verdeo La Parmesana 15 g", 949, { aisle }), "cebolla de verdeo");
    expect(verdeo("Almacén › Condimentos y Especias › Especias")).toBe(0);
    expect(verdeo("Frescos › Verduras")).toBeGreaterThan(0.45);
    expect(verdeo("Frutas y Verduras › Especias y Hierbas Aromáticas")).toBeGreaterThan(0.45);
  });

  it("meat the ingredient itself is still matches", () => {
    expect(relevance(ing("jamon-cocido"), product("Jamón cocido feteado 150 g", 3000), "jamon cocido natural")).toBeGreaterThan(0.45);
    expect(relevance(ing("panceta-ahumada"), product("Panceta ahumada feteada 150 g", 9000), "panceta ahumada")).toBeGreaterThan(0.45);
    expect(relevance(ing("atun-lata"), product("Lomitos de atún al natural 170 g", 3000), "lomitos de atun al natural 170 g")).toBeGreaterThan(0.45);
  });

  it("rejects non-food aisles", () => {
    expect(relevance(ing("queso-rallado"), product("Rallador de queso acero", 3000, { aisle: "Bazar > Cocina" }), "queso rallado")).toBe(0);
  });

  it("requires the head noun: chicken quarters are not pechuga", () => {
    expect(relevance(ing("pechuga-pollo"), product("Pollo cuarto trasero x kg", 4000, { weighable: true }), "pechuga de pollo")).toBe(0);
  });

  it("keeps a trap word when the ingredient itself says it", () => {
    // "Cebolla de verdeo" is the ingredient, so "verdeo" is not a trap for it.
    expect(relevance(ing("cebolla-verdeo"), product("Cebolla de verdeo x atado", 900), "cebolla de verdeo")).toBeGreaterThan(0.45);
  });

  it("scores the plain product high, and a matching aisle higher than a wrong one", () => {
    const cebolla = ing("cebolla");
    const plain = relevance(cebolla, product("Cebolla x kg", 1500, { weighable: true }), "cebolla");
    expect(plain).toBeGreaterThan(0.8);
    const goodAisle = relevance(cebolla, product("Cebolla x kg", 1500, { weighable: true, aisle: "Frescos > Verduras" }), "cebolla");
    const badAisle = relevance(cebolla, product("Cebolla x kg", 1500, { weighable: true, aisle: "Lácteos > Quesos" }), "cebolla");
    expect(goodAisle).toBeGreaterThanOrEqual(plain);
    expect(badAisle).toBeLessThan(plain);
  });
});

describe("rankProducts: picking", () => {
  const arroz = ing("arroz");

  it("the cheapest product that covers the need wins, counting packs", () => {
    const picks = rankProducts(
      arroz,
      1500,
      [
        product("Arroz largo fino Gallo Oro 1 kg", 2000), // 2 packs: 4000
        product("Arroz largo fino Molinos Ala 500 g", 900), // 3 packs: 2700
        product("Arroz largo fino Lucchetti 5 kg", 7000), // 1 pack: 7000
      ],
      "arroz largo fino",
    );
    expect(picks[0].product.name).toBe("Arroz largo fino Molinos Ala 500 g");
    expect(picks[0].qty).toBe(3);
    expect(picks[0].cost).toBe(2700);
    expect(picks[0].covers).toBe(1500);
  });

  it("a pick that costs many times our estimate isn't the ingredient: better none", () => {
    const limon = ing("limon");
    expect(rankProducts(limon, 1000, [product("Limon 30 g", 900)], "limon")).toEqual([]);
    // One whole kilo for a 100 g need is the store's pack, not a mistake.
    expect(names(rankProducts(limon, 100, [product("Limon 1 kg", 2200)], "limon"))).toEqual(["Limon 1 kg"]);
  });

  it("a weight written in ml still counts packs", () => {
    expect(rankProducts(ing("muzzarella"), 1000, [product("Queso Muzzarella Dia 500 Ml.", 8990)], "queso muzzarella")[0].qty).toBe(2);
  });

  it("a trap product never wins, however cheap", () => {
    const picks = rankProducts(ing("batata"), 1000, [product("Dulce de batata 1 kg", 100), product("Batata x kg", 3700, { weighable: true })], "batata");
    expect(names(picks)).toEqual(["Batata x kg"]);
  });

  it("skips unavailable and unpriced products", () => {
    const picks = rankProducts(
      arroz,
      1000,
      [product("Arroz largo fino 1 kg", 500, { available: false }), product("Arroz largo fino 1 kg", 0), product("Arroz largo fino 1 kg", 1800)],
      "arroz largo fino",
    );
    expect(picks.map((p) => p.product.price)).toEqual([1800]);
  });

  it("skips a NaN or infinite price (NaN slipped past `price <= 0` and showed '$ NaN')", () => {
    const picks = rankProducts(
      arroz,
      1000,
      [product("Arroz largo fino 1 kg", NaN), product("Arroz largo fino 1 kg", Infinity), product("Arroz largo fino 1 kg", 1800)],
      "arroz largo fino",
    );
    expect(picks.map((p) => p.product.price)).toEqual([1800]);
    expect(Number.isFinite(picks[0].cost)).toBe(true);
  });

  it("returns [] when nothing is relevant", () => {
    expect(rankProducts(arroz, 1000, [product("Lavandina 1 L", 900), product("Fideos tirabuzón 500 g", 800)], "arroz largo fino")).toEqual([]);
  });

  it("never ranks a product below the 0.45 relevance floor", () => {
    const products = [product("Arroz largo fino 1 kg", 1800), product("Arroz yamaní integral 1 kg", 1500), product("Arroz con leche postre", 900)];
    for (const p of rankProducts(arroz, 1000, products, "arroz largo fino")) {
      expect(relevance(arroz, p.product, "arroz largo fino")).toBeGreaterThanOrEqual(0.45);
    }
  });
});

describe("unitsFor", () => {
  it("weighable by the kilo: rounds up to whole kilos with a 5% tolerance", () => {
    const p = product("Pechuga de pollo x kg", 8600, { weighable: true, cartUnitSize: 1 });
    expect(unitsFor(p, ing("pechuga-pollo"), 1300)).toEqual({ qty: 2, covers: 2000 });
    expect(unitsFor(p, ing("pechuga-pollo"), 1040)).toEqual({ qty: 1, covers: 1000 });
    expect(unitsFor(p, ing("pechuga-pollo"), 10)).toEqual({ qty: 1, covers: 1000 });
  });

  it("weighable in half kilo steps (VTEX unitMultiplier 0.5)", () => {
    const p = product("Carne picada común x kg", 14000, { weighable: true, cartUnitSize: 0.5 });
    expect(unitsFor(p, ing("carne-picada"), 1300)).toEqual({ qty: 3, covers: 1500 });
  });

  it("weighable products for counted ingredients use a typical unit weight", () => {
    const p = product("Palta x kg", 6000, { weighable: true, cartUnitSize: 1 });
    // 3 paltas ≈ 660 g → 1 kg covers 1000 / 220 paltas.
    const u = unitsFor(p, ing("palta"), 3)!;
    expect(u.qty).toBe(1);
    expect(u.covers).toBeCloseTo(1000 / 220);
    // Unknown items default to 200 g each.
    const zap = unitsFor(product("Zapallito x kg", 3000, { weighable: true }), { ...ing("palta"), id: "zapallito-redondo" }, 6)!;
    expect(zap).toEqual({ qty: 2, covers: 10 });
  });

  it("can't weigh a liquid", () => {
    expect(unitsFor(product("Leche x kg", 1000, { weighable: true }), ing("leche"), 1000)).toBeNull();
  });

  it("uses the parsed content when the units agree", () => {
    const leche = ing("leche");
    expect(unitsFor(product("Leche entera La Serenísima 1 L", 1900), leche, 1500)).toEqual({ qty: 2, covers: 2000 });
    expect(unitsFor(product("Leche entera sachet 1 L", 1900), leche, 1040)).toEqual({ qty: 1, covers: 1000 });
    expect(unitsFor(product("Huevos blancos x 12", 4300), ing("huevos"), 18)).toEqual({ qty: 2, covers: 24 });
    expect(unitsFor(product("Huevos blancos x 30", 9000), ing("huevos"), 18)).toEqual({ qty: 1, covers: 30 });
  });

  it("falls back to the ingredient's typical pack when content is unknown or in another unit", () => {
    const arroz = ing("arroz"); // 1 kg pack
    expect(unitsFor(product("Arroz largo fino", 1500, { content: null }), arroz, 2500)).toEqual({ qty: 3, covers: 3000 });
    expect(unitsFor(product("Arroz largo fino", 1500, { content: { amount: 3, unit: "u" } }), arroz, 500)).toEqual({ qty: 1, covers: 1000 });
  });

  it("always buys at least one", () => {
    expect(unitsFor(product("Arroz largo fino 1 kg", 1500), ing("arroz"), 0)!.qty).toBe(1);
  });
});

describe("rankProducts: allergens the product's name gives away", () => {
  const pan = ing("pan-hamburguesa");
  const products = [product("Pan de hamburguesa con sésamo 4 u", 900), product("Pan de hamburguesa clásico 4 u", 1400), product("Pan de hamburguesa sin sésamo 4 u", 1600)];

  it("a household that avoids sésamo never gets the bun that says it has it", () => {
    expect(names(rankProducts(pan, 4, products, "pan de hamburguesa", ["sesamo"]))).toEqual(["Pan de hamburguesa clásico 4 u", "Pan de hamburguesa sin sésamo 4 u"]);
  });

  it("everyone else still gets the cheapest", () => {
    expect(rankProducts(pan, 4, products, "pan de hamburguesa")[0].product.name).toBe("Pan de hamburguesa con sésamo 4 u");
  });
});

describe("namesAvoided: egg, dairy and every mention", () => {
  const { namesAvoided } = require("@/lib/stores/match");
  it("egg and dairy in the form that adds them to something else", () => {
    expect(namesAvoided("Fideos tallarines al huevo 500 g", ["huevo"])).toBe(true);
    expect(namesAvoided("Pan de hamburguesa con leche", ["lacteos"])).toBe(true);
    expect(namesAvoided("Leche de coco 400 ml", ["lacteos"])).toBe(false);
    expect(namesAvoided("Fideos tallarines 500 g", ["huevo", "lacteos"])).toBe(false);
  });
  it("a «sin» on the first mention doesn't excuse the second", () => {
    expect(namesAvoided("Mix sin nueces, con almendras", ["frutos_secos"])).toBe(true);
    expect(namesAvoided("Mix sin nueces", ["frutos_secos"])).toBe(false);
  });
  it("a hand-picked breaded cut is flagged for a celiac household whatever its aisle", () => {
    const { needsTaccCheck } = require("@/features/cart/model");
    expect(needsTaccCheck({ ingredientId: "pechuga-pollo", category: "carniceria" }, { name: "Pechuga rebozada x kg" })).toBe(true);
    expect(needsTaccCheck({ ingredientId: "pechuga-pollo", category: "carniceria" }, { name: "Suprema empanada x kg" })).toBe(true);
    expect(needsTaccCheck({ ingredientId: "pechuga-pollo", category: "carniceria" }, { name: "Pechuga de pollo x kg" })).toBe(false);
  });
});

describe("relevance: produce is named for what it is (seen on Carrefour when the fresh one was out)", () => {
  const veg = { aisle: "Frutas y Verduras" };
  it.each([
    ["limon", "limon x kg", "Bizcochuelo Exquisita de limón en caja 540 g"],
    ["perejil", "perejil atado", "Pan rallado Mamá Cocina con ajo y perejil 500 g"],
    ["albahaca", "albahaca fresca", "Aceite Oliva Con Albahaca La Toscana 250 Ml."],
    ["albahaca", "albahaca atado", "Albahaca Dos Anclas Sob 35 Grm"],
    ["zapallo-anco", "zapallo anco", "Zapallo Anco Cocido Santa Maria"],
  ])("%s is not «%s» → %s", (id, term, name) => {
    expect(relevance(ing(id), product(name, 1000), term)).toBe(0);
  });
  it.each([
    ["limon", "limon x kg", "Limón x kg."],
    ["perejil", "perejil atado", "Perejil x atado"],
    ["espinaca", "espinaca atado", "Hojas de espinaca x 300 g"],
    ["morron-rojo", "pimiento rojo x kg", "Pimiento Rojo Xkg"],
    ["cebolla-verdeo", "cebolla de verdeo", "Cebolla De Verdeo X Uni"],
  ])("%s still matches «%s» → %s", (id, term, name) => {
    expect(relevance(ing(id), product(name, 1000, veg), term)).toBeGreaterThan(0.45);
  });
});

it("relevance: «Hongos champignon … bandeja» (ChangoMás) is still the fresh one", () => {
  const veg = { aisle: "Frutas y Verduras" };
  expect(relevance(ing("champinones"), product("Hongos Champignon Hongos Del Pilar Bandeja 200g", 5000, veg), "champignon")).toBeGreaterThan(0.45);
});
