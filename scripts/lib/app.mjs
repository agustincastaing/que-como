// Import the app's pure modules (src/lib/...) from a Node script:
//   const { resolveCart } = await importApp("src/lib/cart.ts");
import { registerHooks } from "node:module";
import { load, resolve } from "./app-hooks.mjs";

globalThis.__DEV__ = false;
registerHooks({ resolve, load });

export function importApp(path) {
  return import(new URL(`../../${path}`, import.meta.url).href);
}
