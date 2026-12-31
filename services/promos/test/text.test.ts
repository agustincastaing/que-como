/** @jest-environment node */
import { mentionsModo, resolveIssuer, walletIn } from "../src/lib/issuers";
import { parseRobots, robotsDisallows } from "../src/lib/http";
import {
  appearsLiterally,
  detectChannels,
  findDateRange,
  parseMoney,
  readCaps,
  readInstallments,
  readMinPurchase,
  readPrograms,
  weekdaysFromPhrase,
  weekdaysInLegal,
  weekdaysFrom,
} from "../src/lib/text";
import { inclusiveEndFromTimestamp, startFromTimestamp } from "../src/lib/time";

describe("números", () => {
  it("lee montos con separador de miles", () => {
    expect(parseMoney("$20.000")).toBe(20000);
    expect(parseMoney("$ 9.500")).toBe(9500);
    expect(parseMoney("1.660.608.000")).toBe(1660608000);
    expect(parseMoney("20000")).toBe(20000);
  });
  it("la regla literal: el número tiene que estar escrito", () => {
    expect(appearsLiterally(15000, "Tope de devolución: $15.000")).toBe(true);
    expect(appearsLiterally(15000, "Tope de devolución: QUINCE MIL PESOS")).toBe(false);
    expect(appearsLiterally(25, "25% de reintegro")).toBe(true);
  });
});

describe("fechas", () => {
  it.each([
    ["DESDE EL 01/10/2026 HASTA EL 31/03/2027 AMBAS FECHAS INCLUSIVE", "2026-10-01", "2027-03-31"],
    ["Vigencia del 01/11 al 30/11/2026. Aplican exclusiones.", "2026-11-01", "2026-11-30"],
    ["DESDE EL 03/11/26 HASTA EL 31/01/27 ABONANDO CON", "2026-11-03", "2027-01-31"],
    ["LOS DÍAS LUNES DESDE EL 01 DE OCTUBRE HASTA EL 31 DE OCTUBRE DE 2026", "2026-10-01", "2026-10-31"],
    ["TODOS LOS LUNES COMPRENDIDOS ENTRE EL 1 DE OCTUBRE Y EL 31 DE DICIEMBRE DE 2026", "2026-10-01", "2026-12-31"],
    ["PROMOCIÓN VÁLIDA LOS LUNES DE OCTUBRE DEL 2026 PARA COMPRAS", "2026-10-01", "2026-10-31"],
    ["VIGENTE LOS MIÉRCOLES DE OCTUBRE, NOVIEMBRE Y DICIEMBRE DE 2026.", "2026-10-01", "2026-12-31"],
    ["(I) DEL 01/10/2026 00:00 AL 31/10/2026 23:59, INCLUYENDO AMBAS FECHAS", "2026-10-01", "2026-10-31"],
    ["Desde las 00:00 horas del día 1 de noviembre de 2026 hasta las 23:59 horas del día 31 de diciembre de 2026", "2026-11-01", "2026-12-31"],
    ["EMITIDAS EN LA REPÚBLICA ARGENTINA EL DÍA LUNES 02/11/2026 A TRAVÉS DE WWW", "2026-11-02", "2026-11-02"],
  ])("%s", (text, from, to) => {
    expect(findDateRange(text)).toMatchObject({ from, to });
  });
  it("sin vigencia escrita devuelve null", () => {
    expect(findDateRange("Sin tope de reintegro. Aplican exclusiones.")).toBeNull();
  });
  it("timestamps de fin exclusivos", () => {
    expect(inclusiveEndFromTimestamp(Date.parse("2026-12-01T00:00:00+00:00"))).toBe("2026-11-30");
    expect(inclusiveEndFromTimestamp(1798772400000)).toBe("2026-12-31"); // 2027-01-01 00:00 ART
    expect(inclusiveEndFromTimestamp(Date.parse("2026-10-31T23:59:00-03:00"))).toBe("2026-10-31");
    expect(startFromTimestamp(Date.parse("2026-11-01T00:00:00+00:00"))).toBe("2026-11-01");
  });
});

describe("días", () => {
  it("frases cortas", () => {
    expect(weekdaysFromPhrase("Sabado y Domingo")).toEqual([0, 6]);
    expect(weekdaysFromPhrase("De Lunes a Viernes")).toEqual([1, 2, 3, 4, 5]);
    expect(weekdaysFromPhrase("Miércoles ")).toEqual([3]);
  });
  it("días que nombra un legal", () => {
    expect(weekdaysInLegal("VÁLIDO TODOS LOS MIÉRCOLES DE OCTUBRE 2026")).toEqual([3]);
    expect(weekdaysInLegal("PARA COMPRAS REALIZADAS LOS DIAS LUNES Y VIERNES EN LAS SUCURSALES")).toEqual([1, 5]);
  });
});

describe("topes y mínimos", () => {
  it("tope con período y titular", () => {
    expect(readCaps("Tope de devolución (POR MES Y POR CUENTA) $20.000 - Exclusivo")).toMatchObject({ known: true, caps: [{ amount: 20000, period: "mes", per: "cuenta" }], assumed: false });
    expect(readCaps("Tope de reintegro $12.000 por semana para clientes")).toMatchObject({ caps: [{ amount: 12000, period: "semana" }] });
    expect(readCaps("TOPE DE REINTEGRO $20.000 POR BANCO POR MES")).toMatchObject({ caps: [{ amount: 20000, period: "mes", per: "banco" }] });
  });
  it("sin período: se asume lo más conservador y se marca", () => {
    expect(readCaps("Tope de devolución: $15.000")).toMatchObject({ known: true, caps: [{ amount: 15000, period: "vigencia", per: "persona" }], assumed: true });
  });
  it("sin tope explícito", () => {
    expect(readCaps("Sin tope de reintegro. Aplican exclusiones.")).toMatchObject({ known: true, caps: [] });
    expect(readCaps("Aplican exclusiones. Ver legales.")).toMatchObject({ known: false, caps: [] });
  });
  it("segmentos: se queda con el menor", () => {
    const r = readCaps("Cartera general con tope de reintegro $ 15.000 por transacción, para Segmento Unico tope de reintegro $ 25.000 por transacción");
    expect(r.caps).toEqual([{ amount: 15000, period: "compra", per: "persona" }]);
    expect(r.tiered).toBe(true);
  });
  it("el presupuesto de la campaña no es un tope", () => {
    expect(readCaps("o hasta alcanzar la suma de $1.660.608.000 en concepto de reintegros").known).toBe(false);
  });
  it("mínimo de compra", () => {
    expect(readMinPurchase("Mínimo de compra de $15.000")).toBe(15000);
    expect(readMinPurchase("Exclusivo en sucursales en compras a partir de $150.000. (MP3)")).toBe(150000);
    expect(readMinPurchase("Válido para compras mayores o iguales a $35.000")).toBe(35000);
    expect(readMinPurchase("en compras iguales o superiores a $ 40.000")).toBe(40000);
  });
  it("cuotas: la mayor de la lista", () => {
    expect(readInstallments("3-6-9-12-18 cuotas sin interés con tarjetas")).toBe(18);
    expect(readInstallments("18 CUOTAS SIN INTERÉS")).toBe(18);
  });
});

describe("canal", () => {
  it.each([
    ["Exclusivo en sucursales. Pagando con QR desde la app de tu banco", ["sucursal"]],
    ["10% OFF Todos los Medios de Pago - EXCLUSIVO ONLINE", ["online"]],
    ["DESDE EL 01/10/26 HASTA EL 31/12/26 EN CONSUMOS PRESENCIALES Y ONLINE", ["sucursal", "online"]],
    ["Exclusivo para compras presenciales, en Vea.com.ar y telefónicas", ["sucursal", "online"]],
    ["No válido para venta online (Coto Digital). Aplican exclusiones.", ["sucursal"]],
  ])("%s", (text, channels) => {
    expect(detectChannels(text)?.channels).toEqual(channels);
  });
  it("sin señal devuelve null", () => {
    expect(detectChannels("20% de descuento con tarjeta Visa")).toBeNull();
  });
});

describe("emisores y billeteras", () => {
  it("resuelve nombres de las fuentes", () => {
    expect(resolveIssuer("Banco_Nacion")).toBe("bna");
    expect(resolveIssuer("banco Nacion")).toBe("bna");
    expect(resolveIssuer("Banco Nación BNA")).toBe("bna");
    expect(resolveIssuer("Cuenta Dni")).toBe("cuentadni");
    expect(resolveIssuer("Tarjeta_Standard_Master_Carrefour")).toBe("tarjeta-carrefour");
    expect(resolveIssuer("Cuenta Digital")).toBe("cuenta-carrefour");
    expect(resolveIssuer(" Tarjeta Naranja X")).toBe("naranjax");
    expect(resolveIssuer("Sol")).toBe("del-sol");
    expect(resolveIssuer("Club la voz")).toBeUndefined();
  });
  it("MODO la billetera, no 'de este modo'", () => {
    expect(mentionsModo("PAGANDO CON QR DE MODO")).toBe(true);
    expect(mentionsModo("DESDE APP MODO O APP DE BANCOS ADHERIDOS")).toBe(true);
    expect(mentionsModo("SE CALCULARA DE MODO QUE EL TOPE")).toBe(false);
    expect(walletIn("Pagando con MODO desde la app de Ciudad")).toBe("modo");
  });
  it("jubilados: requisito vs. extra", () => {
    expect(readPrograms("Exclusivo Jubilados - Con Visa débito")).toEqual(["jubilado"]);
    expect(readPrograms("10% de descuento con Cuenta DNI ¡Sin Tope!. Y si sos jubilado tope de $5.000")).toEqual([]);
  });
});

describe("robots.txt", () => {
  it("respeta Disallow con comodines", () => {
    const modo = parseRobots("User-agent: *\nUser-agent: GPTBot\n# Disallow API routes\nDisallow: /api/\nDisallow: /*_error\n");
    expect(robotsDisallows(modo, "/api/promos")).toBe("/api/");
    expect(robotsDisallows(modo, "/promos/coto-noviembre26")).toBeNull();
    expect(robotsDisallows(modo, "/coupon_error")).toBe("/*_error");
    const coto = parseRobots("# Disallow all crawlers access to all pages.\n\nUser-agent: *\nDisallow: /\n");
    expect(robotsDisallows(coto, "/sitios/cdigi/static/content/images/x.png")).toBe("/");
  });
});

describe("weekdaysFrom", () => {
  it("reads only flags that are true, Sunday = 0", () => {
    expect(weekdaysFrom({ monday: true, friday: true, sunday: false })).toEqual([1, 5]);
    expect(weekdaysFrom({ sunday: true, saturday: true })).toEqual([0, 6]);
    expect(weekdaysFrom({ monday: "true" })).toEqual([]);
    expect(weekdaysFrom(undefined)).toEqual([]);
  });
});
