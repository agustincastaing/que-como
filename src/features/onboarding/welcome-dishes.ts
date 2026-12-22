// The seven plates on the welcome's table: dishes of the catalog that read well in a circle, from red to green.

import { type Dish, WELCOME_RING } from "@/features/table/plates";

export const WELCOME_DISHES: readonly Dish[] = ["milanesas-con-pure", "noquis-con-filetto", "estofado-de-carne", "pizza-casera", "bowl-de-quinoa", "fideos-con-tuco", "pollo-al-horno-con-papas"].map((recipeId, i) => ({ slot: `welcome-${i}`, recipeId }));

/** The table as the welcome leaves it for the first question. */
export const WELCOME_TABLE = { dishes: WELCOME_DISHES, ring: WELCOME_RING };
