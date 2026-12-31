// Domain types shared by the data catalog, the planner and the cart builder.

export type Allergen =
  | "gluten"
  | "lacteos"
  | "huevo"
  | "frutos_secos"
  | "mani"
  | "pescado"
  | "mariscos"
  | "soja"
  | "sesamo";

export type Diet = "omnivoro" | "vegetariano" | "vegano" | "pescetariano";

export type Protein =
  | "vacuna"
  | "pollo"
  | "cerdo"
  | "pescado"
  | "mariscos"
  | "huevo"
  | "legumbres"
  | "lacteos"
  | "tofu"
  | "ninguna";

export type MealType = "almuerzo" | "cena";

export type Unit = "g" | "ml" | "u";

export type IngredientCategory =
  | "carniceria"
  | "pescaderia"
  | "verduleria"
  | "lacteos"
  | "almacen"
  | "panaderia"
  | "congelados"
  | "fiambreria";

/** A purchasable ingredient, shared across recipes so the cart can consolidate. */
export interface Ingredient {
  id: string; // kebab-case, e.g. "pechuga-pollo"
  name: string; // "Pechuga de pollo"
  category: IngredientCategory;
  /** Search queries that find this product on Argentine supermarket sites, best first. */
  searchTerms: string[];
  /** Typical pack sold at the supermarket. */
  pack: { size: number; unit: Unit; label: string }; // { size: 1000, unit: "g", label: "1 kg" }
  /** Estimated ARS price per pack, late 2026. Fallback when live prices are unavailable. */
  estPriceArs: number;
  /** Days it keeps in the fridge/pantry once bought. Used to order the week. */
  shelfLifeDays: number;
  /** Units are weight-sold (carnicería/verdulería) when true: the store sells by kg. */
  soldByWeight?: boolean;
  allergens?: Allergen[];
  /** Words in a product name that make it something else ("galletit" for limón, "parmesana" for perejil fresco): never matched. */
  avoid?: string[];
}

export interface RecipeIngredient {
  ingredientId: string;
  /** Quantity for ONE portion. */
  qty: number;
  unit: Unit;
  note?: string; // "picada", "en cubos"
}

export interface ImageCredit {
  author: string;
  license: string; // "Unsplash License", "CC BY-SA 4.0", ...
  sourceUrl: string;
}

export interface Recipe {
  id: string;
  name: string;
  /** One line, rioplatense voice. "El clásico de los domingos, sin vueltas." */
  description: string;
  mealTypes: MealType[];
  timeMinutes: number;
  difficulty: "facil" | "media";
  /** 1 = económico, 2 = medio, 3 = premium */
  costTier: 1 | 2 | 3;
  diets: Diet[]; // diets this recipe is compatible with
  allergens: Allergen[];
  protein: Protein;
  tags: string[]; // "clasico", "rapido", "para-chicos", "horno", "liviano", "rinde-sobras", "invierno", "verano"
  ingredients: RecipeIngredient[];
  /** Things assumed at home: sal, pimienta, aceite. Not added to the cart. */
  pantry: string[];
  steps: string[];
  image: string; // "/recipes/<id>.jpg"
  imageCredit?: ImageCredit;
  /** CSS object-position for crops (top-down tables, off-centre plates). Default "50% 50%". */
  focus?: string;
}

// ---------------------------------------------------------------------------
// Onboarding profile and generated plan

export type StoreId = "coto" | "carrefour" | "dia" | "jumbo" | "disco" | "vea" | "changomas" | "laanonima";

export type TimePreference = "rapido" | "normal" | "sin-apuro";

export interface Profile {
  adults: number;
  kids: number;
  /** Weekly grocery budget for the planned meals, ARS. */
  budgetWeekly: number;
  diet: Diet;
  avoidAllergens: Allergen[];
  /** Proteins the household does not want. */
  dislikedProteins: Protein[];
  /** Ingredient ids the household does not want. */
  dislikedIngredients: string[];
  time: TimePreference;
  meals: MealType[];
  /** Days of the week being planned, 1..7: shorter than `weekDays` when that week started mid-week. */
  days: number;
  /** Days in a full week of this household (the next weeks plan these). Absent: same as `days`. */
  weekDays?: number;
  /** Cook dinner for tomorrow's lunch too (cook once, eat twice). */
  leftovers: boolean;
  store: StoreId;
  postalCode?: string;
  /** "Lo más barato posible": budgetWeekly holds the cheapest plan's cost. */
  cheapest?: boolean;
  /** "No quiero poner tope": budgetWeekly holds the slider's maximum (what the planner aims under), and no screen measures the week against it. */
  noCap?: boolean;
  /** «Más verdura»: dishes with plenty of veg come up more. True or absent, never false. */
  moreVeg?: true;
  /** «Menos carne roja»: beef and pork come up less. True or absent, never false; only with the «de todo» diet. */
  lessRedMeat?: true;
  /** Dishes taken out one by one («No proponerlo más»), oldest first: never planned until they're added back in Vos. Absent: none. */
  removedRecipes?: string[];
}

export interface PlannedMeal {
  day: number; // 0-based index from plan start
  meal: MealType;
  recipeId: string;
  /** Portions to cook. Twice the household when leftovers cover tomorrow's lunch. */
  portions: number;
  /** True when this slot is eaten from the previous dinner's leftovers. */
  fromLeftovers?: boolean;
  /** Chosen by hand (a swap): editing an answer keeps it while it still fits. */
  picked?: boolean;
}

export interface Plan {
  id: string;
  createdAt: string; // ISO
  startDate: string; // ISO date, first planned day
  seed: number;
  meals: PlannedMeal[];
}

export interface CartLineEstimate {
  ingredientId: string;
  needed: number; // in ingredient pack unit
  unit: Unit;
  packs: number;
  /** For weight-sold items the quantity to ask for, in grams. */
  weightToBuy?: number;
  estCost: number;
  usedBy: string[]; // recipe ids
  /** Part of the need already at home (Despensa): `needed` is what's left to buy. */
  fromPantry?: number;
}
