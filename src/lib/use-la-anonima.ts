// Whether La Anónima sells online where the person is. It prices by branch, and its supermarket is online only in
// some cities: without a postal code, or with one it has no branch for, its prices would be some other city's.

import { useEffect, useState } from "react";
import { laAnonimaBranch } from "./stores/laanonima";

/** The note, and the reason «Continuar» is held back, for a postal code where it has no online supermarket. */
export const NO_LA_ANONIMA_ONLINE = "La Anónima no vende online en ese código postal.";

/** "unknown": not answered yet, or the lookup failed. Treated as yes: the cart says so if the store fails. */
export type LaAnonimaReach = "sells" | "no-online" | "no-postal-code" | "unknown";

const validCp = (postalCode: string | undefined) => (postalCode && /^\d{4}$/.test(postalCode) ? postalCode : null);
const reachOf = (branch: unknown): LaAnonimaReach => (branch ? "sells" : "no-online");

/** Asks the store (or the lookup's cache, when a search already asked). `enabled` false asks nothing (the person is looking at another store). */
export function useLaAnonimaReach(postalCode: string | undefined, enabled = true): LaAnonimaReach {
  const cp = validCp(postalCode);
  const [answer, setAnswer] = useState<{ cp: string; reach: LaAnonimaReach } | null>(null);
  useEffect(() => {
    if (!enabled || !cp) return;
    let live = true;
    laAnonimaBranch(cp).then(
      (branch) => live && setAnswer({ cp, reach: reachOf(branch) }),
      () => live && setAnswer({ cp, reach: "unknown" }),
    );
    return () => {
      live = false;
    };
  }, [enabled, cp]);
  if (!cp) return "no-postal-code";
  return answer?.cp === cp ? answer.reach : "unknown";
}
