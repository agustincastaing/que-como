// Module hooks that let plain Node (22.18+, which strips TypeScript types) run the
// app's pure modules from src/: the "@/" alias, imports without extension, JSON
// imports without `with { type: "json" }`, and AsyncStorage as an in-memory map.
// Registered by app.mjs (module.registerHooks, in-thread); only for scripts, never part of the app bundle.
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);
const SHIM = new URL("./async-storage-shim.mjs", import.meta.url).href;
const EXTS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

function find(base) {
  for (const ext of EXTS) {
    const url = new URL(base.href + ext);
    const path = fileURLToPath(url);
    if (existsSync(path) && statSync(path).isFile()) return url.href;
  }
  return null;
}

export function resolve(specifier, context, next) {
  if (specifier === "@react-native-async-storage/async-storage") return { url: SHIM, shortCircuit: true };
  if (specifier.startsWith("@/")) {
    const hit = find(new URL(`src/${specifier.slice(2)}`, root));
    if (hit) return { url: hit, shortCircuit: true };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith(new URL("src/", root).href)) {
    const hit = find(new URL(specifier, context.parentURL));
    if (hit) return { url: hit, shortCircuit: true };
  }
  return next(specifier, context);
}

export function load(url, context, next) {
  if (url.endsWith(".json")) return { format: "module", source: `export default ${readFileSync(fileURLToPath(url), "utf8")};`, shortCircuit: true };
  if (url.endsWith(".ts") || url.endsWith(".tsx")) return next(url, { ...context, format: "module-typescript" });
  return next(url, context);
}
