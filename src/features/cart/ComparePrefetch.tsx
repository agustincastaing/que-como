// Mounted once in the root layout: the two default comparisons (cart-compare.ts) start as soon as
// the current store's list is in and the JS thread is idle, whatever tab is open, so «Cambiar de
// súper» and the total card in Compras usually have them ready on the first visit.
//
// Why not right at launch: each comparison is one search per product (150–370 KB of JSON to parse
// per search) and must not compete with Semana's first frames or with the list itself. So it waits
// for that list (Semana asks for it), then a beat, then idle time, and runs 2 store calls at once
// (cart-client's background mode). On a relaunch within 8 h the saved lines answer it with no network.

import { type AppState, useAppState } from "@/lib/app-state";
import { useCart } from "@/lib/cart-client";
import { comparisonStores, mainSettled } from "@/lib/cart-compare";
import { useIdleOnce } from "./useComparison";

/** After the list is in: lets Semana repaint with its prices before the comparisons start. */
const WARM_AFTER_MS = 1200;

export function ComparePrefetch() {
  const app = useAppState();
  if (!app?.plan || !app.profile) return null;
  return <Warm app={app} />;
}

function Warm({ app }: { app: AppState }) {
  // Only watches the current store's list (Semana and Compras ask for it).
  const main = useCart(app, undefined, { enabled: false });
  const settled = mainSettled(main);
  const idle = useIdleOnce(settled, WARM_AFTER_MS);
  const [a, b] = comparisonStores(app.store);
  useCart(app, a, { enabled: settled && idle, background: true });
  useCart(app, b, { enabled: settled && idle, background: true });
  return null;
}
