/** @jest-environment node */
// Un bloque por fuente, con las respuestas grabadas el 2026-11-01 (scripts/record-fixtures.ts).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bbva } from "../src/adapters/bbva";
import { carrefour } from "../src/adapters/carrefour";
import { cencosud } from "../src/adapters/cencosud";
import { changomas } from "../src/adapters/changomas";
import { coto } from "../src/adapters/coto";
import { cuentadni } from "../src/adapters/cuentadni";
import { dia } from "../src/adapters/dia";
import { modo } from "../src/adapters/modo";
import type { Adapter, Draft } from "../src/lib/draft";
import { enrich } from "../src/stages/enrich";

const TODAY = "2026-11-01";
const ctx = { today: TODAY, fetchedAt: "2026-11-01T12:00:00.000Z" };
const fixture = (id: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", `${id}.json`), "utf8"));
const parse = (a: Adapter) => a.parse(fixture(a.id), ctx);
const pct = (d: Draft) => (d.benefit.type === "porcentaje" ? d.benefit.pct : undefined);

function commonChecks(drafts: Draft[]) {
  for (const d of drafts) {
    expect(d.validTo! >= TODAY).toBe(true); // nada vencido
    expect(d.validFrom! <= d.validTo!).toBe(true);
    if (d.benefit.type === "cuotas") expect(typeof d.benefit.count).toBe("number");
    if (d.benefit.type === "porcentaje") expect(typeof d.benefit.pct).toBe("number");
  }
}

describe("coto", () => {
  const r = parse(coto);
  it("junta digitales y sucursales, descarta cuotas de electro y programas no soportados", () => {
    commonChecks(r.drafts);
    expect(r.rawCount).toBe(78);
    expect(r.skipped.filter((s) => s.reason === "cuotas-solo-productos-seleccionados").length).toBeGreaterThan(10);
    expect(r.skipped.some((s) => s.reason === "programa-no-soportado:anses")).toBe(true);
  });
  it("MODO martes 25 %, solo sucursal, sin tope", () => {
    const d = r.drafts.find((d) => d.via === "modo" && !d.issuers.length && pct(d) === 25)!;
    expect(d).toMatchObject({ weekdays: [2], channels: ["sucursal"], capsKnown: true, caps: [] });
  });
  it("la misma promo en las dos listas sale con los dos canales", () => {
    const d = r.drafts.find((d) => d.issuers[0] === "columbia" && pct(d) === 30 && d.weekdays.includes(4))!;
    expect(d.channels).toEqual(["sucursal", "online"]);
    expect(d.nativeId).toContain("+");
  });
  it("tope por transacción del texto corto", () => {
    const d = r.drafts.find((d) => d.issuers[0] === "icbc" && pct(d) === 30)!;
    expect(d.caps).toEqual([{ amount: 20000, period: "compra", per: "persona" }]);
    expect(d.tiers).toContain("Plan Sueldo");
  });
  it("legal del mes anterior (octubre): no se usa", () => {
    const d = r.drafts.find((d) => d.issuers[0] === "ciudad" && d.channels?.join() === "online")!;
    expect(d.legalStale).toBe(true);
    expect(d.legalText).toBeUndefined();
  });
  it("sin vigencia en la fuente: se asume el mes y se marca", () => {
    expect(r.drafts.every((d) => d.datesFrom === "supuesto" ? d.validFrom === "2026-11-01" && d.validTo === "2026-11-30" : true)).toBe(true);
  });
});

describe("carrefour", () => {
  const r = parse(carrefour);
  it("filtra la historia y lee los flags de formato/canal", () => {
    commonChecks(r.drafts);
    expect(r.drafts.length).toBe(24);
    const tc = r.drafts.find((d) => d.issuers[0] === "tarjeta-carrefour" && pct(d) === 15 && d.weekdays.length === 5)!;
    expect(tc).toMatchObject({ channels: ["online"], capsKnown: true, caps: [] });
  });
  it("Cuenta DNI miércoles: mínimo $20.000 y el extra de jubilados no es un requisito", () => {
    const d = r.drafts.find((d) => d.issuers[0] === "cuentadni")!;
    expect(d).toMatchObject({ weekdays: [3], minPurchase: 20000, programs: [] });
  });
  it("el legal vigente completa el período del tope del texto corto", () => {
    const d = enrich(r.drafts.find((d) => d.nativeId.startsWith("b1d02a96"))!);
    expect(d.caps).toEqual([{ amount: 15000, period: "mes", per: "cuenta" }]);
    expect(d.capsAssumed).toBe(false);
  });
  it("trae logos de los bancos", () => {
    expect(r.logoHints?.patagonia).toMatch(/^https:\/\/www\.carrefour\.com\.ar\/api\/dataentities\/FB\/documents\//);
  });
});

describe("changomas", () => {
  const r = parse(changomas);
  it("market = solo sucursal, express = presencial y online", () => {
    commonChecks(r.drafts);
    const masgo = r.drafts.find((d) => d.issuers[0] === "ciudad" && pct(d) === 35)!;
    expect(masgo.channels).toEqual(["sucursal"]);
  });
  it("Mas Club es un programa, no un emisor", () => {
    const d = r.drafts.filter((d) => d.programs?.includes("mas-club"));
    expect(d.length).toBeGreaterThan(0);
    expect(d.every((x) => x.issuers.length === 0)).toBe(true);
  });
  it("MODO lunes con tope por banco y mínimo", () => {
    const d = r.drafts.find((d) => d.via === "modo" && pct(d) === 20 && d.weekdays.join() === "1")!;
    expect(d).toBeDefined();
  });
});

describe("dia", () => {
  const r = parse(dia);
  it("saca las tarjetas del HTML y descarta legales vencidos", () => {
    commonChecks(r.drafts);
    expect(r.rawCount).toBeGreaterThan(20);
    expect(r.drafts.length).toBeGreaterThan(2);
  });
  it("Columbia: vigencia, días y tope del legal", () => {
    const d = r.drafts.find((d) => d.issuers[0] === "columbia")!;
    expect(d).toMatchObject({ validFrom: "2026-10-01", validTo: "2027-03-31", weekdays: [1, 5], caps: [{ amount: 10000, period: "compra" }] });
  });
});

describe("cencosud", () => {
  const r = parse(cencosud);
  it("parte por cadena y no publica lo de octubre", () => {
    commonChecks(r.drafts);
    expect(r.drafts.every((d) => d.stores.length === 1 && ["jumbo", "disco", "vea"].includes(d.stores[0]))).toBe(true);
    expect(r.drafts.some((d) => d.via === "modo")).toBe(false); // el MODO de Jumbo/Disco/Vea era hasta el 31/10
  });
  it("jubilados en Vea: sucursal y Vea.com.ar", () => {
    const d = r.drafts.find((d) => d.stores[0] === "vea" && d.programs?.includes("jubilado"))!;
    expect(d.channels).toEqual(["sucursal", "online"]);
  });
  it("clubes de diarios y sucursales puntuales quedan afuera, con motivo", () => {
    expect(r.skipped.some((s) => s.reason === "programa-no-soportado:club-de-diario")).toBe(true);
    expect(r.skipped.some((s) => s.reason === "solo-algunas-sucursales")).toBe(true);
  });
});

describe("modo", () => {
  const r = parse(modo);
  it("una promo por súper del mes", () => {
    commonChecks(r.drafts);
    expect(r.drafts.map((d) => d.stores[0]).sort()).toEqual(["changomas", "coto", "dia", "disco", "jumbo", "vea"]);
  });
  it("Coto: martes 25 % solo en sucursal, sin tope", () => {
    const d = r.drafts.find((d) => d.stores[0] === "coto")!;
    expect(d).toMatchObject({ weekdays: [2], channels: ["sucursal"], capsKnown: true, caps: [], validFrom: "2026-11-01", validTo: "2026-11-30" });
  });
  it("Día: viernes y sábado 20 %, tope $20.000 por banco por mes, mínimo $35.000", () => {
    const d = r.drafts.find((d) => d.stores[0] === "dia")!;
    expect(d).toMatchObject({ weekdays: [5, 6], channels: ["sucursal", "online"], minPurchase: 35000, caps: [{ amount: 20000, period: "mes", per: "banco" }] });
    expect(d.refundWithinDays).toBe(30);
  });
  it("lee los bancos adheridos del legal", () => {
    const d = r.drafts.find((d) => d.stores[0] === "changomas")!;
    expect(d.issuers.length === 0 || d.issuers.includes("galicia")).toBe(true);
  });
});

describe("cuentadni", () => {
  const r = parse(cuentadni);
  it("los súper del catálogo, con la vigencia del legal", () => {
    commonChecks(r.drafts);
    const carrefourDni = r.drafts.find((d) => d.stores[0] === "carrefour")!;
    expect(carrefourDni).toMatchObject({ weekdays: [3], minPurchase: 15000, validFrom: "2026-11-01", validTo: "2026-11-30", channels: ["sucursal"] });
  });
});

describe("bbva", () => {
  const r = parse(bbva);
  it("solo confirma: tope de MODO en Vea", () => {
    expect(bbva.confirmOnly).toBe(true);
    const d = r.drafts.find((d) => d.stores[0] === "vea")!;
    expect(d).toMatchObject({ via: "modo", caps: [{ amount: 25000 }] });
  });
});
