// Guard: Metro doesn't tree-shake, so importing from the "lucide-react-native" index ships and
// evaluates all ~1,900 icons (1.6 MB of bytecode, run at launch). Icons come from
// src/components/ui/icons.ts, the only file allowed to import lucide, one file per icon.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(__dirname, "../../..");
const ICONS = join(SRC, "components/ui/icons.ts");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(tsx?|jsx?|mjs|cjs)$/.test(name) ? [p] : [];
  });
}

// import … from "lucide-react-native[/…]", export … from, require(…), import(…); comments are ignored.
const LUCIDE = /(?:from\s*|require\(\s*|import\(\s*)["'](lucide-react-native(?:\/[^"']*)?)["']/g;
const code = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("lucide icon imports", () => {
  it("no file under src/ imports lucide-react-native except components/ui/icons.ts", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      if (file === ICONS || file === __filename) continue;
      for (const m of code(file).matchAll(LUCIDE)) offenders.push(`${relative(SRC, file)}: ${m[1]}`);
    }
    expect(offenders).toEqual([]);
  });

  it("icons.ts only uses per-icon deep imports, never the package index", () => {
    const specs = [...code(ICONS).matchAll(LUCIDE)].map((m) => m[1]);
    expect(specs.length).toBeGreaterThan(0);
    expect(specs.filter((s) => !/^lucide-react-native\/icons\/[a-z0-9-]+$/.test(s))).toEqual([]);
  });
});
