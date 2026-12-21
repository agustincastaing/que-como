// Picks the product that best covers an ingredient need: relevant to the
// ingredient, available, and cheapest for the quantity actually needed.

import { estPrice } from "../estimates";
import { fold } from "../text";
import type { Allergen, Ingredient, IngredientCategory } from "../types";
import type { StoreProduct } from "./types";
import { isPrice } from "./util";

const STOP = new Set(["de", "del", "la", "el", "los", "las", "con", "en", "x", "y", "a", "al", "para", "sin"]);

export const norm = (s: string) => fold(s).replace(/[^a-z0-9\s]/g, " ");

const tokens = (s: string) => norm(s).split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t));

// Product words that turn a staple into something else, unless the ingredient itself says so.
const TRAPS = [
  "dulce de leche", "rebozad", "saborizad", "sabor ", "galletit", "alfajor", "postre", "yogur", "helado",
  "condiment", "snack", "chips", "barrita", "infantil", "bebe", "baby", "mascota", "perro", "gato", "shampoo", "jabon",
  "detergent", "listo para", "pre frit", "prefrit", "light", "deshidratad", "en polvo", "medallon", "nugget",
  "bocadit", "empanad", "romana", "hamburgues", "aderezo", "figura", "sorpresa", "semilla", "acondicionador",
  "chocolate", "pascua", "codorniz", "relleno", "rellena", "milanesa", "salsa", "sopa", "pure ", "untable",
  "crema de", "mermelada", "jugo", "bebida", "gaseosa", "polvo para", "premezcla", "congelado de",
  "verdeo", "morad", " verde", "amarill", "queso", "pizza", "mixto", "en aceite", "trozos", "tarta", "papin", "pastelit", "raviol", "sorrentin", "risotto", "nacho",
  "penne", "fideo", "tortilla", "con vegetales", "quiche", "pan de", "galleta", "tostada",
  // "Dce. batata" is dulce de batata; "Batatas fritas" are not batatas.
  "dulce de", "dce ", "frit",
  // Coated or seasoned ("Filet de merluza croc. hierbas"), and what only tastes of it.
  "croc", "crujient", "finas hierbas", "pimienta", "ahumad", "bombon",
];

// Aisles that are never food.
const NON_FOOD = ["perfumer", "limpieza", "bazar", "juguet", "mascota", "jardin", "electro", "belleza", "cuidado personal", "textil", "libreria", "automotor", "ferreter", "cuidado del cabello", "semilla", "pelador", "utensilio", "cocina y comedor", "rallador", "cuchill"];

// Aisle words that confirm the ingredient's category.
const AISLE_HINTS: Record<IngredientCategory, string[]> = {
  carniceria: ["carn", "pollo", "ave", "cerdo", "vacun", "embutid", "chacinad", "achura"],
  pescaderia: ["pescad", "mar", "congelad"],
  verduleria: ["verdu", "fruta", "hortaliz"],
  lacteos: ["lacteo", "queso", "leche", "manteca", "crema", "huevo"],
  almacen: ["almacen", "aceite", "pasta", "arroz", "legumbre", "conserva", "harina", "condiment", "aderezo", "reposter", "especia", "enlatad", "salsa", "caldo", "sopa", "desayuno", "cereal", "comida", "secos", "oriental", "internacional", "gourmet"],
  panaderia: ["panader", "pan", "almacen", "tortilla"],
  fiambreria: ["fiambre", "pasta", "tapa", "masa", "congelad", "refrigerad", "queso", "vegan", "vegetarian", "tofu"],
  congelados: ["congelad"],
};

// Other animals a cut must not come from (nalga de cerdo is not nalga).
const ANIMALS = ["cerdo", "pollo", "pavo", "cordero", "soja", "vegetal", "vegan", "merluza", "salmon", "atun"];

// Meat in something that isn't the meat ("Ravioles de jamón y ricota"): the dish doesn't call for it, and a vegetarian home may be eating it.
const MEATS = ["carne", "jamon", "pollo", "cerdo", "pavo", "panceta", "bacon", "salmon", "atun"];

// Aisles fresh produce is never in: the dried, the seasoning, the snack ("Cebolla ahumada" in Condimentos).
const NOT_PRODUCE_AISLES = ["condiment", "especia", "snack", "galletit", "golosina", "caldo", "aderezo", "bebida", "elaborad"];

// Top-level aisles too broad to say anything ("Frescos").
const GENERIC_AISLES = new Set(["frescos", "almacen", "alimentos"]);

const UNIT_WORDS = new Set(["kg", "g", "gr", "grs", "ml", "cc", "l", "lt", "lts", "unidad", "unidades", "un", "uni", "lata", "atado", "paquete", "bandeja", "sobre", "brik", "cubos", "caja", "maple", "bolsa", "suelto"]);

// Words a produce name may open with before the vegetable itself ("Hojas de espinaca", "Planta de lechuga").
const PRODUCE_LEAD = new Set(["hoja", "planta", "cabeza", "ramo", "ramito", "fresco", "fresca", "hongo", "diente"]);

function stem(t: string) {
  return t.replace(/(es|s)$/, "");
}

const coreTokens = (s: string) => tokens(s).filter((t) => !/^\d/.test(t) && !UNIT_WORDS.has(t));

/** 0..1 relevance of a product for an ingredient; 0 means "never pick this". */
export function relevance(ing: Ingredient, product: StoreProduct, term: string): number {
  const name = norm(product.name);
  const aisle = norm(product.aisle ?? "");
  const nameStems = new Set(tokens(product.name).map(stem));
  const ingText = norm(`${ing.name} ${ing.searchTerms.join(" ")}`);

  if (NON_FOOD.some((w) => aisle.includes(w) || name.includes(w))) return 0;
  if (TRAPS.some((t) => name.includes(t) && !ingText.includes(t.trim()))) return 0;
  // The ingredient's own list (ingredients.json `avoid`): "Almohaditas limón" is not limón, "Perejil La Parmesana" is dried.
  if (ing.avoid?.some((w) => name.includes(norm(w)))) return 0;
  if (ing.category === "carniceria" || ing.category === "pescaderia") {
    if (ANIMALS.some((a) => name.includes(a) && !ingText.includes(a))) return 0;
  } else if (MEATS.some((a) => new RegExp(`\\b${a}(es|s)?\\b`).test(name) && !ingText.includes(a))) return 0;
  // Fresh produce is never the canned one ("tomate" is not "tomate perita en lata" nor "tomate triturado").
  if (ing.category === "verduleria" && (/\b(lata|conserva|triturad\w*)\b/.test(name) || aisle.includes("conserva"))) return 0;
  if (ing.category === "verduleria" && !/verdu|fruta|hortaliz/.test(aisle) && NOT_PRODUCE_AISLES.some((w) => aisle.includes(w))) return 0;

  const termCore = coreTokens(term).map(stem);
  const nameCore = coreTokens(ing.name.replace(/\(.*?\)/g, "")).map(stem);
  if (!termCore.length && !nameCore.length) return 0;
  if (ing.category === "verduleria") {
    // Dried in a sachet or already cooked is another product ("Albahaca Dos Anclas sob", "Zapallo anco cocido").
    if (/\b(sob|deshidratad\w*|disecad\w*|cocid\w*|noisette|a la crema|al horno|dos anclas|alicante)\b/.test(name)) return 0;
    // Produce is named for what it is ("Limón x kg", "Atado de perejil"): a name that opens with something else
    // only mentions it ("Bizcochuelo de limón", "Pan rallado con ajo y perejil", "Aceite de oliva con albahaca").
    const first = coreTokens(product.name).map(stem).find((t) => !PRODUCE_LEAD.has(t));
    const heads = [termCore[0], nameCore[0]].filter(Boolean);
    if (first && !heads.some((h) => first === h || first.startsWith(h) || h.startsWith(first))) return 0;
  }
  const has = (t: string) => nameStems.has(t) || name.includes(t);
  const frac = (ts: string[]) => (ts.length ? ts.filter(has).length / ts.length : 0);
  // The head noun has to be there: "Pollo cuarto trasero" is not pechuga.
  if (!(nameCore[0] && has(nameCore[0])) && !(termCore[0] && has(termCore[0]))) return 0;
  const hit = Math.max(frac(termCore), frac(nameCore));
  // Missing the modifier is a different product: "Cebolla" is not "cebolla morada".
  if (hit < 0.6) return 0;
  const termHit = termCore.length && termCore.every(has) ? 0.25 : 0;
  // The product name should start with what we want ("Cebolla x kg"), not mention it in passing.
  const lead = termCore.length && name.trim().startsWith(termCore[0]) ? 0.1 : 0;
  let aisleScore = 0;
  if (aisle) {
    if (AISLE_HINTS[ing.category].some((w) => aisle.includes(w))) aisleScore = 0.15;
    else if (!GENERIC_AISLES.has(aisle.trim())) aisleScore = -0.35;
  }
  return Math.max(0, Math.min(1, hit * 0.7 + termHit + lead + aisleScore));
}

// Typical weight of one unit when the store sells by kg but recipes count units.
const GRAMS_PER_UNIT: Record<string, number> = { palta: 220, huevos: 60 };

/** How many cart units cover `needed` (in the ingredient's unit). */
export function unitsFor(product: StoreProduct, ing: Ingredient, needed: number): { qty: number; covers: number } | null {
  const unit = ing.pack.unit;
  if (product.weighable) {
    const step = product.cartUnitSize * 1000; // grams per cart unit
    const grams = unit === "g" ? needed : unit === "u" ? needed * (GRAMS_PER_UNIT[ing.id] ?? 200) : null;
    if (grams == null) return null;
    const qty = Math.max(1, Math.ceil(grams / step - 0.05));
    return { qty, covers: unit === "g" ? qty * step : qty * step / (GRAMS_PER_UNIT[ing.id] ?? 200) };
  }
  const c = product.content;
  // Stores write a solid's weight in ml and the other way round ("Muzzarella 500 Ml."): close enough to count packs with.
  if (c && (c.unit === unit || (c.unit !== "u" && unit !== "u"))) {
    const qty = Math.max(1, Math.ceil(needed / c.amount - 0.05));
    return { qty, covers: qty * c.amount };
  }
  // Unknown content: assume the product is the ingredient's typical pack.
  const qty = Math.max(1, Math.ceil(needed / ing.pack.size - 0.05));
  return { qty, covers: qty * ing.pack.size };
}

/**
 * A pick that costs this many times our estimate isn't the ingredient ("Cebolla ahumada", 33 jars, for 2 kg of
 * onions). Wide on purpose: estimates age, and the real thing has come out at up to 6 times one.
 */
const MAX_OVER_ESTIMATE = 8;

/** Our estimate for this much of it, or for one pack when that's more (the store may only sell the whole kilo). */
const estimateOf = (ing: Ingredient, needed: number) => Math.max(1, Math.ceil(needed / ing.pack.size - 0.05)) * estPrice(ing);

export interface Pick {
  product: StoreProduct;
  /** Cart units to add (packs, or weight steps for weighables). */
  qty: number;
  cost: number;
  /** What the user ends up with, in the ingredient unit. */
  covers: number;
  score: number;
}

// Words that say a product has gluten, for celiac households.
const GLUTEN_WORDS = /\b(trigo|rebozad\w*|empanad[oa]s?|apanad\w*|pan rallado|semola|cebada|centeno|avena|malta|multicereal\w*|croc\w*|crujiente\w*|crispy|nuggets?|empaniz\w*|tempura|con gluten)\b/;
const GLUTEN_FREE = /\b(sin tacc|sin gluten|libre de gluten)\b/;

/** True when the product name says it's certified gluten-free ("Sin TACC"). */
export function saysGlutenFree(name: string) {
  return GLUTEN_FREE.test(norm(name));
}

// Allergens a product's own name gives away ("Pan de hamburguesa con sésamo"): never picked for a household that avoids them.
// Dairy, egg and soy only in the form that adds them to something else ("al huevo", "con leche"): the household's
// recipes never ask for the ingredient itself, and "leche de coco" must stay.
const ALLERGEN_WORDS: Partial<Record<Allergen, RegExp>> = {
  sesamo: /\bsesamo\b/g,
  mani: /\bmani\b/g,
  frutos_secos: /\b(nuez|nueces|almendras?|avellanas?|castanas? de caju|pistachos?)\b/g,
  huevo: /\b(al|con|de) huevos?\b/g,
  lacteos: /\b(con (leche|queso|manteca|crema)|a la crema|al queso|lacteos?)\b/g,
  soja: /\b(con|de) soja\b/g,
};
/** True when the product's name says it has something the household avoids. */
export function namesAvoided(name: string, avoid: Allergen[]) {
  const n = norm(name);
  return avoid.some((a) => {
    const re = ALLERGEN_WORDS[a];
    if (!re) return false;
    // Every mention counts ("sin nueces, con almendras"); "sin sésamo" says the opposite.
    for (const m of n.matchAll(re)) if (!/\bsin\s+$/.test(n.slice(0, m.index))) return true;
    return false;
  });
}

/** Meat, fish or produce that was prepared, not just cut ("Filet de merluza a la romana", anything frozen): it may carry gluten. */
const PREPARED = /\b(hierbas|pimienta|marinad\w*|adobad\w*|condimentad\w*|sazonad\w*|saborizad\w*|rellen\w*|hamburgues\w*|medallon\w*|milanesa\w*|albondiga\w*|bastoncito\w*|salchicha\w*|nuggets?|patitas?|crispy|empaniz\w*|tempura|formitas?|marinera|morcilla\w*|congelad\w*|cocid\w*|horno|crema|salsa|romana|provenzal)\b/;

export function isPrepared(p: { name: string; aisle: string | null }) {
  return PREPARED.test(norm(p.name)) || /congelad|elaborad|comidas|fiambre|listos|preparad|rotiser/.test(norm(p.aisle ?? ""));
}

/** True when the product's own name says it has gluten ("con harina de trigo") and doesn't claim Sin TACC. */
export function saysGluten(name: string) {
  return GLUTEN_WORDS.test(norm(name)) && !saysGlutenFree(name);
}

export function rankProducts(ing: Ingredient, needed: number, products: StoreProduct[], term: string, avoid: Allergen[] = []): Pick[] {
  const picks: Pick[] = [];
  const celiac = avoid.includes("gluten");
  products.forEach((product, rank) => {
    // NaN slips past `price <= 0`: require a real price so a total never reads "$ NaN".
    if (!product.available || !isPrice(product.price)) return;
    if (celiac && GLUTEN_WORDS.test(norm(product.name)) && !saysGlutenFree(product.name)) return;
    if (namesAvoided(product.name, avoid)) return;
    const rel = relevance(ing, product, term) + (celiac && saysGlutenFree(product.name) ? 0.3 : 0);
    if (rel < 0.45) return;
    const u = unitsFor(product, ing, needed);
    if (!u) return;
    const cost = u.qty * product.price;
    if (cost > estimateOf(ing, needed) * MAX_OVER_ESTIMATE) return;
    // Waste is bought-but-unused amount relative to the need.
    const waste = Math.max(0, u.covers - needed) / Math.max(needed, 1);
    picks.push({ product, qty: u.qty, cost, covers: u.covers, score: rel * 2 - rank * 0.04 - Math.min(waste, 3) * 0.15 });
  });
  if (!picks.length) return [];
  // Among clearly relevant options, the cheapest way to cover the need wins.
  const bestRel = Math.max(...picks.map((p) => p.score));
  const shortlist = picks.filter((p) => p.score >= bestRel - 0.35);
  shortlist.sort((a, b) => a.cost - b.cost);
  const rest = picks.filter((p) => !shortlist.includes(p)).sort((a, b) => b.score - a.score);
  return [...shortlist, ...rest];
}
