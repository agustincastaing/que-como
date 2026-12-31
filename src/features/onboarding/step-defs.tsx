// The onboarding questions as data: what each step asks, when it can't go on,
// and the control it shows (steps/*). Onboarding.tsx walks this list.

import type { DoodleName } from "@/components/ui";
import { WalletCloud } from "@/features/promos/WalletCloud";
import { WalletCounter, WalletStep } from "@/features/promos/WalletStep";
import { catalog } from "@/lib/catalog";
import { eligibleRecipes } from "@/lib/planner";
import { hasPicks } from "@/lib/promos/wallet";
import { type LaAnonimaReach, NO_LA_ANONIMA_ONLINE } from "@/lib/use-la-anonima";
import { baseProfile, type Draft } from "./draft";
import { AlergiasStep, CasaStep, DiasStep, DietaStep, HogarStep, NoComenStep, PresupuestoStep, type StepProps, SuperStep, TiempoStep } from "./steps";

/** Answers a step's validation needs from outside the draft. */
export interface StepFacts {
  /** Whether La Anónima sells online at the draft's postal code (useLaAnonimaReach). */
  laAnonima: LaAnonimaReach;
}

export type StepId = "hogar" | "dias" | "presupuesto" | "alergias" | "dieta" | "no-comen" | "pago" | "super" | "tiempo" | "casa";

export interface StepDef {
  id: StepId;
  /** Only used in the header when editing from Vos. */
  name: string;
  /** The garabato over the question. */
  doodle: DoodleName;
  question: (d: Draft) => string;
  helper?: (d: Draft, editing: boolean) => string;
  /** Label of the primary when nothing is picked ("Saltear"); becomes "Continuar" otherwise. */
  noneLabel?: (d: Draft) => string | null;
  /** `editing`: one step from Vos, with the rest of the saved answers already in place. */
  blocked?: (d: Draft, editing: boolean) => string | null;
  /** `facts`: what the step can't tell from the draft alone (answers from the network), as React state. */
  validate?: (d: Draft, facts: StepFacts) => string | null;
  /** Short controls float in the upper-middle; long lists start right under the question. */
  align: "center" | "top";
  /** Reachable only from Vos (editar=1), not part of the first-run flow. */
  editOnly?: boolean;
  /** A line over the primary button (the live promo counter). */
  /** `today` and `now` as the steps get them (StepProps). */
  footerNote?: (d: Draft, today: string, now: number) => React.ReactNode;
}

// Eight questions, one decision each. Defaults make "Continuar" available from the start.
export const STEPS: StepDef[] = [
  { id: "hogar", name: "Quiénes comen", doodle: "plato", question: () => "¿Cuántos son en casa?", helper: () => "Las porciones las ajustamos solos.", align: "center" },
  {
    id: "dias",
    name: "Días y comidas",
    doodle: "olla",
    question: () => "¿Qué días cocinás?",
    helper: (_, editing) => (editing ? "Tocá hasta qué día planeamos." : "Tocá el último día que cocinás."),
    align: "center",
    blocked: (d) => (d.meals.length ? null : "Elegí al menos una comida."),
  },
  { id: "presupuesto", name: "Presupuesto", doodle: "ticket", question: () => "¿Cuánto por semana?", helper: () => "Solo lo del súper.", align: "center" },
  {
    id: "alergias",
    name: "Restricciones",
    doodle: "espiga",
    question: () => "¿Alguien no puede comer algo?",
    helper: () => "Lo sacamos de todo. Igual revisá las etiquetas.",
    noneLabel: (d) => (d.avoidAllergens.length ? null : "No, nadie"),
    // An allergy can leave no recipe at all (with the diet, and when editing with what they don't eat): the week would be empty.
    blocked: (d, editing) => (noRecipes(editing ? d : { ...d, dislikedProteins: [], dislikedIngredients: [] }) ? "Con estas restricciones no tenemos recetas todavía. Sacá alguna para seguir." : null),
    align: "top",
  },
  {
    id: "dieta",
    name: "Cómo comen",
    doodle: "verduras",
    question: () => "¿Cómo comen?",
    align: "top",
    blocked: (d, editing) =>
      noRecipes({ ...d, dislikedProteins: [], dislikedIngredients: [] })
        ? `Todavía no tenemos recetas ${DIET_RECIPES[d.diet]} sin eso. Elegí otra opción o revisá las restricciones.`
        : editing && noRecipes(d)
          ? `Con lo que no comen, no nos quedan recetas ${DIET_RECIPES[d.diet]}. Elegí otra opción o revisá esa lista.`
          : null,
  },
  {
    id: "no-comen",
    name: "Lo que no comen",
    doodle: "sarten",
    question: () => "¿Algo que no quieran ver?",
        noneLabel: (d) => (d.dislikedIngredients.length || d.dislikedProteins.length ? null : "Saltear"),
    blocked: (d) => (noRecipes(d) ? "No queda ninguna receta: sacá algo." : null),
    align: "top",
  },
  {
    id: "pago",
    name: "Medios de pago",
    doodle: "ticket",
    question: () => "¿Con qué pagás?",
    helper: () => "Nunca te pedimos números de tarjeta.",
    // Skippable without guilt: "Prefiero no decirlo" is kept apart from "no tengo tarjetas".
    noneLabel: (d) => (hasPicks(d.wallet) || d.wallet.none ? null : "Prefiero no decirlo"),
    footerNote: (d, today, now) => <WalletCounter picks={d.wallet} today={today} now={now} />,
    align: "top",
  },
  {
    id: "super",
    name: "Súper",
    doodle: "changuito",
    question: () => "¿Dónde comprás?",
    // With cards picked, the step itself says what the promos ask for (SuperStep).
    helper: (d) => (hasPicks(d.wallet) ? "" : "Usamos sus precios y productos."),
    validate: (d, facts) =>
      !d.storeTouched
        ? "Elegí dónde comprás."
        : d.postalCode && !/^\d{4}$/.test(d.postalCode)
          ? "Son 4 números, ej.: 1414."
        : // Its prices and stock are per branch, and it sells online only in some cities.
          d.store === "laanonima" && !d.postalCode
          ? "La Anónima tiene precios por sucursal: poné tu código postal."
          : d.store === "laanonima" && facts.laAnonima === "no-online"
            ? NO_LA_ANONIMA_ONLINE
            : null,
    align: "top",
  },
  { id: "tiempo", name: "Tiempo para cocinar", doodle: "reloj", question: () => "¿Cuánto tiempo tenés para cocinar?", align: "top", editOnly: true },
  { id: "casa", name: "Lo que ya tenés", doodle: "mate", question: () => "¿Qué ya tenés en casa?", helper: () => "Lo que tildes no va a la lista de compras.", align: "top", editOnly: true },
];

/** Links from Vos and the plan that predate the merged steps. */
export const ALIASES: Record<string, StepId> = { comidas: "dias" };

const DIET_RECIPES: Record<Draft["diet"], string> = { omnivoro: "para tu casa", vegetariano: "vegetarianas", vegano: "veganas", pescetariano: "pescetarianas" };

/** True when nothing in the catalog fits these answers: the week can't be built. */
function noRecipes(d: Draft) {
  return eligibleRecipes(baseProfile(d), catalog).length === 0;
}

export const STEP_COMPONENTS: Record<StepId, (p: StepProps) => React.ReactNode> = {
  hogar: HogarStep,
  dias: DiasStep,
  presupuesto: PresupuestoStep,
  alergias: AlergiasStep,
  dieta: DietaStep,
  "no-comen": NoComenStep,
  // The first run only asks which ones; what card of each is asked from Vos, where a promo makes it matter.
  pago: ({ d, set, reveal, table }) => (table ? <WalletCloud picks={d.wallet} onChange={(wallet) => set({ wallet })} onSearch={reveal} /> : <WalletStep picks={d.wallet} onChange={(wallet) => set({ wallet })} onSearch={reveal} />),
  super: SuperStep,
  tiempo: TiempoStep,
  casa: CasaStep,
};
