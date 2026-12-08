// The welcome's proof points, kept apart so a test can hold them to what the app really does.

import { STORES } from "@/lib/stores";
import type { StoreInfo } from "@/lib/stores/types";

/** "Coto, Carrefour, Día, Jumbo, Disco, Vea y ChangoMás": every chain we price, short names, in our order. */
export function chainsPhrase(stores: Pick<StoreInfo, "name">[] = STORES): string {
  const names = stores.map((s) => s.name.replace(/\s+Digital$/, ""));
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}` : (names[0] ?? "");
}

export type ProofIcon = "store" | "promo" | "tacc";

/** Three facts the rest of the app backs: live store prices, bank promos by day, Sin TACC as a restriction. */
export const PROOF_POINTS: { icon: ProofIcon; text: string }[] = [
  { icon: "store", text: `Precios reales de ${chainsPhrase()}.` },
  { icon: "promo", text: "Qué día te conviene comprar con tu banco." },
  { icon: "tacc", text: "Recetas sin TACC si en casa hay celíacos, y te marcamos qué productos revisar." },
];
