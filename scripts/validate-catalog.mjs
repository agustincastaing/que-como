#!/usr/bin/env node
// Validates src/data/ingredients.json and src/data/recipes.json. Dependency-free (Node 22).
// Usage: node scripts/validate-catalog.mjs   (exit code 1 on any error)
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (rel) => JSON.parse(readFileSync(join(root, rel), "utf8"));

const ALLERGENS = new Set(["gluten", "lacteos", "huevo", "frutos_secos", "mani", "pescado", "mariscos", "soja", "sesamo"]);
const DIETS = new Set(["omnivoro", "vegetariano", "vegano", "pescetariano"]);
const PROTEINS = new Set(["vacuna", "pollo", "cerdo", "pescado", "mariscos", "huevo", "legumbres", "lacteos", "tofu", "ninguna"]);
const UNITS = new Set(["g", "ml", "u"]);
const CATEGORIES = new Set(["carniceria", "pescaderia", "verduleria", "lacteos", "almacen", "panaderia", "congelados", "fiambreria"]);
const TAGS = new Set(["clasico", "rapido", "para-chicos", "horno", "liviano", "rinde-sobras", "invierno", "verano", "olla", "sarten", "sin-horno", "plato-unico"]);
const MEAL_TYPES = new Set(["almuerzo", "cena"]);

// Ingredients that are meat or fish. Category is the primary signal; EXTRA_* cover anything outside those aisles.
const MEAT_CATEGORIES = new Set(["carniceria", "fiambreria"]);
const NON_MEAT_FIAMBRERIA = new Set(["noquis-papa", "ravioles-ricota", "tapas-tarta", "tapas-empanadas", "tapas-canelones", "tofu"]);
const EXTRA_MEAT = new Set(["caldo-carne", "grasa-vacuna"]);
const EXTRA_FISH = new Set(["atun-lata", "caballa-lata", "anchoas"]);
const ANIMAL_ALLERGENS = new Set(["lacteos", "huevo", "pescado", "mariscos"]);
const EXTRA_ANIMAL = new Set(["miel"]);

// Things assumed at home. They must never be cart ingredients.
const PANTRY_ITEMS = ["sal", "pimienta", "aceite", "agua", "azucar", "vinagre", "oregano", "pimenton", "comino", "aji molido", "laurel"];

const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const pantryNorm = new Set(PANTRY_ITEMS);

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

const ingredients = load("src/data/ingredients.json");
const recipes = load("src/data/recipes.json");

// recipe ids from docs/recipe-ids.md
const idsDoc = readFileSync(join(root, "docs/recipe-ids.md"), "utf8");
const expectedIds = [...idsDoc.matchAll(/^\|\s*([a-z0-9-]+)\s*\|/gm)].map((m) => m[1]).filter((id) => id !== "id" && !/^-+$/.test(id));

// ---------- ingredients
const ingById = new Map();
for (const ing of ingredients) {
  const where = `ingredient "${ing.id}"`;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(ing.id ?? "")) err(`${where}: id must be kebab-case`);
  if (ingById.has(ing.id)) err(`${where}: duplicate id`);
  ingById.set(ing.id, ing);
  if (!ing.name) err(`${where}: missing name`);
  if (!CATEGORIES.has(ing.category)) err(`${where}: bad category ${ing.category}`);
  if (!Array.isArray(ing.searchTerms) || ing.searchTerms.length === 0) err(`${where}: needs searchTerms`);
  if (!ing.pack || !(ing.pack.size > 0) || !UNITS.has(ing.pack.unit) || !ing.pack.label) err(`${where}: bad pack`);
  if (!(ing.estPriceArs > 0)) err(`${where}: bad estPriceArs`);
  if (!(ing.shelfLifeDays > 0)) err(`${where}: bad shelfLifeDays`);
  for (const a of ing.allergens ?? []) if (!ALLERGENS.has(a)) err(`${where}: unknown allergen ${a}`);
  if (ing.avoid !== undefined && (!Array.isArray(ing.avoid) || ing.avoid.some((w) => typeof w !== "string" || !w.trim() || w !== w.toLowerCase())))
    err(`${where}: avoid must be a list of lowercase words`);
  for (const w of ing.avoid ?? []) if (ing.searchTerms.some((t) => t.toLowerCase().includes(w.trim()))) err(`${where}: avoid "${w}" is in its own searchTerms`);
  if (ing.soldByWeight && !(ing.pack.unit === "g" && ing.pack.size === 1000)) err(`${where}: soldByWeight ingredients must use a 1000 g pack`);
  if (pantryNorm.has(norm(ing.id)) || pantryNorm.has(norm(ing.name))) err(`${where}: is a pantry item, must not be an ingredient`);
}

const isFish = (id) => EXTRA_FISH.has(id) || ingById.get(id)?.category === "pescaderia";
const isMeat = (id) => EXTRA_MEAT.has(id) || (MEAT_CATEGORIES.has(ingById.get(id)?.category) && !NON_MEAT_FIAMBRERIA.has(id));
const isAnimal = (id) => {
  if (isMeat(id) || isFish(id) || EXTRA_ANIMAL.has(id)) return true;
  return (ingById.get(id)?.allergens ?? []).some((a) => ANIMAL_ALLERGENS.has(a));
};

// ---------- recipes
const seen = new Set();
const usedIngredients = new Set();
for (const rec of recipes) {
  const where = `recipe "${rec.id}"`;
  if (seen.has(rec.id)) err(`${where}: duplicate id`);
  seen.add(rec.id);
  if (!rec.name) err(`${where}: missing name`);
  if (!rec.description || /!/.test(rec.description)) err(`${where}: description missing or has exclamation marks`);
  if (!Array.isArray(rec.mealTypes) || rec.mealTypes.length === 0 || !rec.mealTypes.every((m) => MEAL_TYPES.has(m))) err(`${where}: bad mealTypes`);
  if (!Number.isInteger(rec.timeMinutes) || rec.timeMinutes <= 0) err(`${where}: bad timeMinutes`);
  if (!["facil", "media"].includes(rec.difficulty)) err(`${where}: bad difficulty`);
  if (![1, 2, 3].includes(rec.costTier)) err(`${where}: bad costTier`);
  if (!PROTEINS.has(rec.protein)) err(`${where}: bad protein ${rec.protein}`);
  for (const t of rec.tags ?? []) if (!TAGS.has(t)) err(`${where}: unknown tag ${t}`);
  for (const d of rec.diets ?? []) if (!DIETS.has(d)) err(`${where}: unknown diet ${d}`);
  for (const a of rec.allergens ?? []) if (!ALLERGENS.has(a)) err(`${where}: unknown allergen ${a}`);
  if (!rec.diets?.includes("omnivoro")) err(`${where}: every recipe must include "omnivoro"`);
  if (!Array.isArray(rec.steps) || rec.steps.length < 4 || rec.steps.length > 8) err(`${where}: needs 4-8 steps (has ${rec.steps?.length})`);
  if (rec.image !== `/recipes/${rec.id}.jpg`) err(`${where}: image must be /recipes/${rec.id}.jpg`);
  if (rec.imageCredit) err(`${where}: imageCredit must not be set here`);
  if (!Array.isArray(rec.ingredients) || rec.ingredients.length === 0) err(`${where}: no ingredients`);

  const ids = rec.ingredients.map((i) => i.ingredientId);
  if (new Set(ids).size !== ids.length) err(`${where}: repeated ingredientId`);

  const declared = new Set();
  for (const ri of rec.ingredients ?? []) {
    const ing = ingById.get(ri.ingredientId);
    if (!ing) {
      err(`${where}: ingredientId "${ri.ingredientId}" not in ingredients.json`);
      continue;
    }
    usedIngredients.add(ing.id);
    if (!(ri.qty > 0)) err(`${where}: ${ri.ingredientId} qty must be > 0`);
    if (!UNITS.has(ri.unit)) err(`${where}: ${ri.ingredientId} bad unit ${ri.unit}`);
    else if (ri.unit !== ing.pack.unit) err(`${where}: ${ri.ingredientId} unit ${ri.unit} != pack unit ${ing.pack.unit}`);
    else if (ri.qty > ing.pack.size * 2 && !ing.soldByWeight) warn(`${where}: ${ri.ingredientId} qty ${ri.qty}${ri.unit} is more than 2 packs for one portion`);
    for (const a of ing.allergens ?? []) declared.add(a);
  }

  const have = new Set(rec.allergens ?? []);
  for (const a of declared) if (!have.has(a)) err(`${where}: allergen "${a}" from ingredients is missing in recipe.allergens`);
  for (const a of have) if (!declared.has(a)) warn(`${where}: allergen "${a}" is declared but no ingredient carries it`);

  const hasMeat = ids.some(isMeat);
  const hasFish = ids.some(isFish);
  const hasAnimal = ids.some(isAnimal);
  const diets = new Set(rec.diets);
  if (diets.has("vegetariano") && (hasMeat || hasFish)) err(`${where}: vegetariano but contains meat/fish (${ids.filter((i) => isMeat(i) || isFish(i)).join(", ")})`);
  if (diets.has("vegano") && hasAnimal) err(`${where}: vegano but contains animal ingredients (${ids.filter(isAnimal).join(", ")})`);
  if (diets.has("pescetariano") && hasMeat) err(`${where}: pescetariano but contains meat (${ids.filter(isMeat).join(", ")})`);
  if (diets.has("vegano") && !diets.has("vegetariano")) err(`${where}: vegano must also be vegetariano`);
  // completeness: declared diets must not be narrower than what the ingredients allow
  if (!hasMeat && !hasFish && !diets.has("vegetariano")) err(`${where}: should include "vegetariano"`);
  if (!hasAnimal && !diets.has("vegano")) err(`${where}: should include "vegano"`);
  if (!hasMeat && !diets.has("pescetariano")) err(`${where}: should include "pescetariano"`);

  const p = rec.protein;
  if (p === "vacuna" && !ids.some((i) => ["carne-picada", "nalga", "bife-chorizo", "carne-estofado"].includes(i))) warn(`${where}: protein vacuna but no beef ingredient`);
  if (p === "pollo" && !ids.some((i) => ["pechuga-pollo", "pata-muslo"].includes(i))) warn(`${where}: protein pollo but no chicken ingredient`);
  if (p === "pescado" && !hasFish) err(`${where}: protein pescado but no fish ingredient`);
  if (p === "ninguna" && (hasMeat || hasFish)) err(`${where}: protein "ninguna" but has meat/fish`);

  for (const item of rec.pantry ?? []) {
    const n = norm(item);
    if (ingById.has(n.replace(/\s+/g, "-")) || [...ingById.values()].some((i) => norm(i.name) === n)) err(`${where}: pantry item "${item}" is also an ingredient`);
  }
  // pantry staples listed as ingredients by name
  for (const ri of rec.ingredients ?? []) {
    const ing = ingById.get(ri.ingredientId);
    if (ing && (pantryNorm.has(norm(ing.id)) || pantryNorm.has(norm(ing.name)))) err(`${where}: pantry staple "${ing.name}" used as ingredient`);
  }
}

for (const id of expectedIds) if (!seen.has(id)) err(`missing recipe id from docs/recipe-ids.md: ${id}`);
for (const id of seen) if (!expectedIds.includes(id)) err(`recipe id not in docs/recipe-ids.md: ${id}`);
if (recipes.length !== expectedIds.length) err(`expected ${expectedIds.length} recipes, found ${recipes.length}`);
for (const ing of ingredients) if (!usedIngredients.has(ing.id)) warn(`ingredient "${ing.id}" is not used by any recipe`);

// images: what scripts/recipe-images.mjs generates for each recipe (the masters are not committed). Only a warning.
const publicDir = join(root, "assets/recipes");
if (existsSync(publicDir)) {
  const files = (id) => [`${id}.webp`, `thumb/${id}.webp`];
  const missing = recipes.filter((r) => files(r.id).some((f) => !existsSync(join(publicDir, f)))).map((r) => r.id);
  if (missing.length) warn(`${missing.length} recipe image(s) missing in assets/recipes (run scripts/recipe-images.mjs)`);
}

// ---------- summary
const count = (arr, f) => arr.reduce((m, x) => ((m[f(x)] = (m[f(x)] ?? 0) + 1), m), {});
const perDiet = {};
for (const r of recipes) for (const d of r.diets) perDiet[d] = (perDiet[d] ?? 0) + 1;
const fmt = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join("  ");
console.log(`ingredients: ${ingredients.length}   recipes: ${recipes.length}`);
console.log(`per diet:      ${fmt(perDiet)}`);
console.log(`per protein:   ${fmt(count(recipes, (r) => r.protein))}`);
console.log(`per costTier:  ${fmt(count(recipes, (r) => `T${r.costTier}`))}`);
console.log(`per mealType:  ${fmt(Object.fromEntries(["almuerzo", "cena"].map((m) => [m, recipes.filter((r) => r.mealTypes.includes(m)).length])))}`);
if (warnings.length) console.log(`\n${warnings.length} warning(s):\n` + warnings.map((w) => `  - ${w}`).join("\n"));
if (errors.length) {
  console.log(`\n${errors.length} error(s):\n` + errors.map((e) => `  x ${e}`).join("\n"));
  process.exit(1);
}
console.log("\nOK: 0 errors");
