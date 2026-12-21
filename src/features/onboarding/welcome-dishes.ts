// The seven plates on the welcome's table: dishes of the catalog that read well in a circle, from red to green.

import type { Dish } from "@/features/table/plates";

export const WELCOME_DISHES: readonly Dish[] = ["milanesas-con-pure", "noquis-con-filetto", "estofado-de-carne", "pizza-casera", "bowl-de-quinoa", "fideos-con-tuco", "pollo-al-horno-con-papas"].map((recipeId, i) => ({ slot: `welcome-${i}`, recipeId }));
