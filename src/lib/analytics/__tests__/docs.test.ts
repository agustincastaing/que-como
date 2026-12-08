// docs/ANALITICA.md lists exactly the events of the catalog (events.ts).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EVENT_NAMES } from "../events";

const doc = readFileSync(join(__dirname, "../../../../docs/ANALITICA.md"), "utf8");
/** The first cell of each table row under «## Eventos»: | `Event Name` | … */
const section = doc.slice(doc.indexOf("\n## Eventos"), doc.indexOf("\n## ", doc.indexOf("\n## Eventos") + 1));
const documented = [...section.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]);

it("every event in the catalog is in docs/ANALITICA.md", () => {
  const missing = EVENT_NAMES.filter((e) => !documented.includes(e));
  expect(missing).toEqual([]);
});

it("every event in docs/ANALITICA.md is in the catalog, once", () => {
  expect(documented.filter((e) => !(EVENT_NAMES as readonly string[]).includes(e))).toEqual([]);
  expect(new Set(documented).size).toBe(documented.length);
});
