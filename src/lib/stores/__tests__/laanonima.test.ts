// La Anónima: its results page read by the real parser (trimmed pages of the live site, 2026-12-21), the branch
// lookup and the search request, and the script injected into its site, actually run in a vm against a faked cart
// that answers like the real one (an amount set per PUT, a 503 on the first add to a new cart, the cart read back
// as the HTML of /carritoPreviewSuper).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { buildLaAnonimaInjection, laAnonimaBranch, laAnonimaSite, parseBranch, parseLaAnonimaSearch, resetLaAnonimaLimit, searchLaAnonima } from "../laanonima";
import type { StoreCartItem } from "../site";
import { isPrice } from "../util";

const page = (name: string) => readFileSync(join(__dirname, "../__fixtures__", `laanonima-search-${name}.html`), "utf8");

describe("parseLaAnonimaSearch", () => {
  const tomate = parseLaAnonimaSearch(page("tomate"));
  const leche = parseLaAnonimaSearch(page("leche"));
  const bySku = (sku: string) => [...tomate, ...leche].find((p) => p.skuId === sku);

  it("reads every product of the page, in its order", () => {
    expect(tomate.map((p) => p.skuId)).toEqual(["3308", "25228", "3694", "27862", "25110", "2997", "25109", "2141"]);
    expect(leche).toHaveLength(8);
    for (const p of [...tomate, ...leche]) {
      expect(p.store).toBe("laanonima");
      expect(isPrice(p.price) && isPrice(p.listPrice) && isPrice(p.unitPrice)).toBe(true);
      expect(p.url).toMatch(/^https:\/\/www\.laanonima\.com\.ar\/[^/]+\/art_\d+\/$/);
    }
  });

  it("a weighable is priced per step of the site's own (half a kilo of tomatoes)", () => {
    expect(bySku("3308")).toMatchObject({
      productId: "0373000",
      name: "Tomate Perita (Kg)",
      weighable: true,
      cartUnitSize: 0.5,
      price: 2495,
      unitPrice: 4990,
      unit: "kg",
      content: { amount: 500, unit: "g" },
      aisle: "Frutas y Verduras › Verduras › Verduras Frescas",
    });
  });

  it("a packaged product, with its discount and its pack size", () => {
    expect(bySku("24127")).toMatchObject({ weighable: false, cartUnitSize: 1, price: 2415, listPrice: 3450, content: { amount: 1000, unit: "ml" }, unit: "l", promo: null, brand: "La Serenisima" });
    expect(bySku("25228")).toMatchObject({ price: 1950, unitPrice: 4875, unit: "kg", content: { amount: 400, unit: "g" } });
  });

  it("a multi-buy costs the single unit's price, with the promo said apart; the store card's price is left out", () => {
    // «Llevando 3, pagás c/u $ 2.033»: one costs $ 3.050.
    expect(bySku("181")).toMatchObject({ price: 3050, listPrice: 3050, promo: "3x2" });
    // «PLUS» (the store's own card) shows $ 2.243; everyone else pays $ 2.804.
    expect(bySku("2270")).toMatchObject({ price: 2804, listPrice: 3050, promo: null });
  });

  const block = (attrs: string, stock = "10", extra = "") =>
    `<input type="hidden" id="position_item_1" value="1" /><div id-codigo-producto="0000001" class="producto-item"><a href="/x/art_0000001/">${extra}<button class="b"
      ${attrs}> Agregar al Carrito</button><span class="input-group-label mas" data-stock="${stock}"></span></a></div>`;
  const good = 'data-cod-anonima="9" data-idarticulo="0000001" data-existencia-super="S" data-step="1" data-nombre = "Arroz &quot;Gallo&quot; x 1 kg" data-marca = "NA" data-precio = "1500" data-precio_anterior = "1500" data-rutacategorias = "Almacén  > Arroz"';

  it("skips what can't be bought at the supermarket or priced, and keeps the rest", () => {
    const html = [
      block(good),
      block(good.replace('data-existencia-super="S"', 'data-existencia-super="N"').replace('"9"', '"8"')),
      block(good.replace('data-precio = "1500"', 'data-precio = "0"').replace('"9"', '"7"')),
      block(good.replace('data-precio = "1500"', 'data-precio = "1.500"').replace('"9"', '"6"')),
      block(good.replace('data-cod-anonima="9"', 'data-cod-anonima=""')),
      block(good.replace('"9"', '"5"'), "0"),
      block(good), // the same product twice: once
    ].join("");
    const ps = parseLaAnonimaSearch(html);
    expect(ps.map((p) => [p.skuId, p.available])).toEqual([["9", true], ["5", false]]);
    expect(ps[0]).toMatchObject({ name: 'Arroz "Gallo" x 1 kg', brand: null, aisle: "Almacén › Arroz", url: "https://www.laanonima.com.ar/x/art_0000001/" });
  });

  it("an empty results page is no products; a page that isn't one is the store failing", () => {
    expect(parseLaAnonimaSearch('<div id="productos-container" class="grid-x"></div>')).toEqual([]);
    expect(() => parseLaAnonimaSearch("<html><title>ERROR: The request could not be satisfied</title></html>")).toThrow();
  });
});

describe("branch", () => {
  const answer = (sucursales: object[], hay = true) => ({ electro: { existeSucursal: true }, super: { haySucursalSuper: hay, sucursales } });

  it("takes the site's pick: the first branch that isn't electronics-only", () => {
    expect(parseBranch(answer([{ idSucursal: "40", soloInformatica: true, descLocalidad: "El Bolsón" }, { idSucursal: "4", soloInformatica: false, descLocalidad: "Bariloche Centro" }]))).toEqual({ id: "4", name: "Bariloche Centro" });
  });

  it("no supermarket there (Buenos Aires city), or an answer that doesn't add up: no branch", () => {
    expect(parseBranch(answer([], false))).toBeNull();
    expect(parseBranch(answer([{ idSucursal: "4; x=1" }]))).toBeNull();
    expect(parseBranch(null)).toBeNull();
  });
});

describe("searchLaAnonima", () => {
  const realFetch = global.fetch;
  let calls: { url: string; init: RequestInit }[] = [];
  const ok = (body: Partial<Response>) => ({ ok: true, status: 200, headers: new Headers(), ...body }) as Response;
  beforeEach(() => {
    calls = [];
    resetLaAnonimaLimit();
    global.fetch = jest.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/sucursal/8400")) return ok({ json: async () => ({ super: { haySucursalSuper: true, sucursales: [{ idSucursal: "4", soloInformatica: false }] } }) });
      if (url.endsWith("/sucursal/9999")) return { ok: false, status: 503, statusText: "Service Unavailable" } as Response;
      if (url.includes("/sucursal/")) return ok({ json: async () => ({ super: { haySucursalSuper: false, sucursales: [] } }) });
      // A term that names a category answers with that category's page, like «leche».
      if (url.endsWith("/buscar/leche")) return { ok: false, status: 302, statusText: "Found", headers: new Headers({ location: "/leches/n3_722/" }) } as Response;
      if (url.endsWith("/buscar/bloqueado")) return { ok: false, status: 403, statusText: "Forbidden", headers: new Headers() } as Response;
      if (url.endsWith("/buscar/afuera")) return { ok: false, status: 302, statusText: "Found", headers: new Headers({ location: "https://evil.example/" }) } as Response;
      return ok({ text: async () => page("tomate") });
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    global.fetch = realFetch;
  });

  const cookieOf = (c: { init: RequestInit }) => (c.init.headers as Record<string, string>).Cookie;

  it("asks for the branch of the postal code, with its own cookies and never the phone's", async () => {
    const ps = await searchLaAnonima("tomate perita", { postalCode: "8400", limit: 3 });
    expect(ps.map((p) => p.skuId)).toEqual(["3308", "25228", "3694"]);
    const search = calls.find((c) => c.url.includes("/buscar/"))!;
    expect(search.url).toBe("https://www.laanonima.com.ar/buscar/tomate%20perita");
    expect(search.init).toMatchObject({ credentials: "omit", redirect: "manual" });
    expect(cookieOf(search)).toBe("Id-Sucursal-Super=4; codigoPostal=8400; seleccionocp=1");
  });

  it("follows the site's redirect to a category page by hand, with the branch along; never off the site", async () => {
    await searchLaAnonima("leche", { postalCode: "8400" });
    const pages = calls.filter((c) => c.url.startsWith("https://www.laanonima.com.ar/"));
    expect(pages.map((c) => c.url)).toEqual(["https://www.laanonima.com.ar/buscar/leche", "https://www.laanonima.com.ar/leches/n3_722/"]);
    expect(pages.map(cookieOf)).toEqual(["Id-Sucursal-Super=4; codigoPostal=8400; seleccionocp=1", "Id-Sucursal-Super=4; codigoPostal=8400; seleccionocp=1"]);
    await expect(searchLaAnonima("afuera")).rejects.toThrow("off the site");
    expect(calls.some((c) => c.url.startsWith("https://evil.example"))).toBe(false);
  });

  it("without a postal code, the site's default prices; with one it has no supermarket for, no prices at all", async () => {
    await searchLaAnonima("tomate");
    const [search] = calls.filter((c) => c.url.includes("/buscar/"));
    expect(cookieOf(search)).toBeUndefined();
    expect(await laAnonimaBranch("1425")).toBeNull();
    await expect(searchLaAnonima("tomate", { postalCode: "1425" })).rejects.toThrow("no online supermarket");
    expect(calls.filter((c) => c.url.includes("/buscar/"))).toHaveLength(1);
  });

  it("asks for a postal code's branch once, however many searches ask at the same time", async () => {
    await Promise.all(["tomate", "cebolla", "papa", "arroz"].map((q) => searchLaAnonima(q, { postalCode: "8300" })).map((p) => p.catch(() => null)));
    expect(calls.filter((c) => c.url.includes("/sucursal/8300"))).toHaveLength(1);
  });

  it("a branch lookup that fails fails the search (not cached at default prices), and isn't asked again for a while", async () => {
    await expect(searchLaAnonima("tomate", { postalCode: "9999" })).rejects.toThrow("503");
    await expect(searchLaAnonima("cebolla", { postalCode: "9999" })).rejects.toThrow("503");
    expect(calls.filter((c) => c.url.includes("/sucursal/9999"))).toHaveLength(1);
    expect(calls.some((c) => c.url.includes("/buscar/"))).toBe(false);
  });

  it("after its firewall turns the phone away, stops asking for a while instead of keeping the block going", async () => {
    await expect(searchLaAnonima("bloqueado")).rejects.toThrow("turned this phone away");
    const before = calls.length;
    await expect(searchLaAnonima("tomate")).rejects.toThrow("paused");
    expect(calls).toHaveLength(before);
  });

  it("only letters, digits and spaces reach the site, like its own search box", async () => {
    await searchLaAnonima("queso crema (light)/untable");
    expect(calls.at(-1)!.url).toBe("https://www.laanonima.com.ar/buscar/queso%20crema%20light%20untable");
    expect(await searchLaAnonima("%%")).toEqual([]);
  });
});

// --- The cart, from inside the site ---------------------------------------------------------------

/** One row of /carritoPreviewSuper, as the site renders it (trimmed). A product without its photo has a placeholder. */
const row = (pid: string, sku: string, qty: number, step: number, line: string) => `<div class="carrito-producto-b" id="producto_${pid}">
<div class="carrito-imagen-b"><a href="/x/art_${pid}/"><img src="${sku ? `https://cdn01wf.laanonima.com.ar/web/images/productos/b/0000002000/${sku}.jpg` : "/imagenes/sin-imagen.jpg"}" class="imagenIz" alt="x"></a></div>
<div class="carrito-cantidad-b"><div class="agregado" id="agregado_01"><div class="input-group rounded">
<span class="input-group-label menos" data-codtener="${pid}" data-accion="minus" data-codigo="${line}" data-existencia-super="S" data-rutacategorias="Lácteos  &gt; Leches" data-maxproductoscompra="24.00" data-codigospinner="${line}"> </span>
<input class="input-group-field" type="text" id="cantidad_item_${pid}_fila" value="${qty}"  maxlength="2" readonly tabindex="0" step="${step === 1 ? " 1 " : step}">
</div></div></div>
<div class="carrito-boton-eliminar-b btn_borrar" data-id="${line}" data-existencia-super="S"></div>
</div>`;

interface Line {
  pid: string;
  sku: string;
  qty: number;
  step: number;
  line: string;
}

/**
 * The site: an anonymous cart, the most of each product it sells per order (by codAnonima), products it doesn't
 * know, and whether the postal code has a supermarket.
 */
function site(
  cart: Line[] = [],
  { max = {}, cold = false, cookie = "", down = false, supermarket = true }: { max?: Record<string, number>; cold?: boolean; cookie?: string; down?: boolean; supermarket?: boolean } = {},
) {
  const calls: string[] = [];
  const steps: Record<string, number> = { "3308": 0.5 };
  const pids: Record<string, string> = { "3308": "0373000", "2270": "0313762", "1732": "2455705", "181": "1785000", own: "9999999" };
  let fresh = cold;
  let n = 0;
  const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body, text: async () => String(body) });
  const fetch = async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url}${init?.body ? " " + init.body : ""}`);
    if (down) return reply(500, "");
    if (url === "/carritoPreviewSuper")
      return { ok: true, status: 200, text: async () => `<div class="contenedor-carrito prueba2">${cart.map((r) => row(r.pid, r.sku, r.qty, r.step, r.line)).join("")}</div>` };
    if (url.startsWith("https://api.laanonima.com.ar/sucursal/"))
      return reply(200, { electro: { existeSucursal: true }, super: supermarket ? { haySucursalSuper: true, sucursales: [{ idSucursal: "4" }] } : { haySucursalSuper: false, sucursales: [] } });
    const put = url.match(/^\/carrito\/super\/articulo\/(\w+)$/);
    if (put && method === "PUT") {
      // The first add to a new cart times out and adds nothing; the same call again works.
      if (fresh) {
        fresh = false;
        return reply(503, { error: "El servidor tardó demasiado tiempo en responder" });
      }
      const sku = put[1];
      if (!pids[sku]) return reply(200, { success: true, data: { statusCode: 500, error: { type: "SERVER_ERROR" } } });
      const { cantidad } = JSON.parse(init!.body!);
      if (cantidad > (max[sku] ?? Infinity)) {
        const description = `Estimado/a, la cantidad máxima de compra para el artículo que ha solicitado es de ${max[sku]}. Muchas gracias.`;
        return reply(200, { success: true, data: { statusCode: 400, error: { type: "BAD_REQUEST", description, code: 0 }, data: [] } });
      }
      const r = cart.find((x) => x.sku === sku);
      if (r) r.qty = cantidad;
      else cart.push({ pid: pids[sku], sku, qty: cantidad, step: steps[sku] ?? 1, line: `l${++n}` });
      return reply(200, { success: true, data: { statusCode: 200, data: { id: "x", idProducto: Number(sku) } } });
    }
    const del = url.match(/^\/carrito\/eliminarArticuloSuper\/(\w+)$/);
    if (del && method === "DELETE") {
      cart = cart.filter((x) => x.line !== del[1]);
      return reply(200, { success: true, redirectUrl: "/carrito" });
    }
    return reply(404, "");
  };
  const document = { cookie };
  const branchSet: string[] = [];
  return {
    calls,
    document,
    branchSet,
    cart: () => cart.map((r) => [r.sku, r.qty]),
    async load(items: StoreCartItem[], before: Record<string, number> = {}, { hostname = "www.laanonima.com.ar", postalCode }: { hostname?: string; postalCode?: string } = {}) {
      const posted: Record<string, unknown>[] = [];
      const window = { ReactNativeWebView: { postMessage: (m: string) => posted.push(JSON.parse(m)) } };
      const persistirRespuestaCodigoPostal = (cp: string, d: { super: { sucursales: { idSucursal: string }[] } }) => {
        branchSet.push(`${cp}:${d.super.sucursales[0].idSucursal}`);
        return true;
      };
      const setCookie = (k: string, v: string) => {
        document.cookie = `${document.cookie ? document.cookie + "; " : ""}${k}=${v}`;
      };
      vm.runInNewContext(buildLaAnonimaInjection(items, "r1", before, postalCode), {
        window,
        document,
        location: { hostname },
        fetch,
        setTimeout: (f: () => void) => setTimeout(f, 0),
        persistirRespuestaCodigoPostal,
        setCookie,
        actualizarUbicacionCabezal: () => {},
        JSON,
        Math,
        Object,
        RegExp,
        String,
        Error,
        Promise,
        encodeURIComponent,
        decodeURIComponent,
        parseFloat,
      });
      for (let i = 0; i < 50 && !posted.some((m) => m.type !== "progress"); i++) await new Promise((r) => setTimeout(r, 5));
      return posted.filter((m) => m.type !== "progress");
    },
  };
}

const item = (skuId: string, qty = 1, name = `Producto ${skuId}`, productId = { "3308": "0373000", "2270": "0313762", "1732": "2455705", "181": "1785000" }[skuId] ?? skuId): StoreCartItem => ({
  skuId,
  productId,
  qty,
  name,
  ...(skuId === "3308" && { weighable: true, cartUnitSize: 0.5 }),
});

describe("the cart, from inside the site", () => {
  it("puts the list in a new cart, weighables in kg, past the 503 of a new cart", async () => {
    const s = site([], { cold: true });
    expect(await s.load([item("2270", 2), item("3308", 3)])).toEqual([{ qc: "r1", type: "done", added: 2, total: 2, failed: [], loaded: { 2270: 2, 3308: 3 }, extra: 0 }]);
    expect(s.cart()).toEqual([["2270", 2], ["3308", 1.5]]);
    expect(s.calls.filter((c) => c.startsWith("PUT"))).toEqual([
      'PUT /carrito/super/articulo/2270 {"cantidad":2,"disponibleYa":0}',
      'PUT /carrito/super/articulo/2270 {"cantidad":2,"disponibleYa":0}',
      'PUT /carrito/super/articulo/3308 {"cantidad":1.5,"disponibleYa":0}',
    ]);
  });

  it("loading again sets the amounts and takes out what left the list, never what the person added", async () => {
    const s = site([{ pid: "9999999", sku: "own", qty: 1, step: 1, line: "own1" }]);
    await s.load([item("2270", 2), item("1732")]);
    await s.load([item("2270", 3)], { 2270: 2, 1732: 1 });
    expect(s.cart()).toEqual([["own", 1], ["2270", 3]]);
    await s.load([item("2270", 1)], { 2270: 3 });
    expect(s.cart()).toEqual([["own", 1], ["2270", 1]]);
  });

  it("an amount the person set on the site is theirs: neither lowered nor taken out", async () => {
    const s = site([
      { pid: "0313762", sku: "2270", qty: 6, step: 1, line: "a" },
      { pid: "2455705", sku: "1732", qty: 4, step: 1, line: "b" },
    ]);
    expect(await s.load([item("2270", 2)], { 1732: 1 })).toEqual([expect.objectContaining({ type: "done", added: 1, extra: 1 })]);
    expect(s.cart()).toEqual([["2270", 6], ["1732", 4]]);
    expect(s.calls.some((c) => /^(PUT|DELETE)/.test(c))).toBe(false);
  });

  it("says what the store didn't take, and what it took less of", async () => {
    const s = site([{ pid: "0313762", sku: "2270", qty: 10, step: 1, line: "a" }], { max: { 2270: 10 } });
    const [done] = await s.load([item("1732"), item("404", 1, "Leche de coco"), item("2270", 33, "Leche entera")]);
    expect(done).toMatchObject({ added: 1, total: 3, failed: ["Leche de coco", "Leche entera (entraron 10 de 33)"], loaded: { 1732: 1 } });
  });

  it("over the most the store sells per order, the most goes in (in kg steps for a weighable)", async () => {
    const s = site([], { max: { 2270: 24, 3308: 15 } });
    const [done] = await s.load([item("2270", 30, "Leche"), item("3308", 40, "Tomate")]);
    expect(s.cart()).toEqual([["2270", 24], ["3308", 15]]);
    expect(done).toMatchObject({ added: 0, failed: ["Leche (entraron 24 de 30)", "Tomate (entraron 30 de 40)"], loaded: { 2270: 24, 3308: 30 } });
  });

  it("a product it can't name by sku is still one of the cart's others", async () => {
    const s = site([{ pid: "7777777", sku: "", qty: 1, step: 1, line: "z" }]);
    expect(await s.load([item("2270")])).toEqual([expect.objectContaining({ type: "done", added: 1, extra: 1 })]);
  });

  it("chooses the branch of the postal code the way the site does, unless it is the chosen one already", async () => {
    const s = site();
    await s.load([item("2270")], {}, { postalCode: "8400" });
    expect(s.branchSet).toEqual(["8400:4"]);
    expect(s.document.cookie).toContain("seleccionocp=1");
    const chosen = site([], { cookie: "seleccionocp=1; codigoPostal=8400; Id-Sucursal-Super=4" });
    await chosen.load([item("2270")], {}, { postalCode: "8400" });
    expect(chosen.branchSet).toEqual([]);
    expect(chosen.calls.some((c) => c.includes("/sucursal/"))).toBe(false);
    // The postal code changed in the app since: the site follows it.
    const moved = site([], { cookie: "seleccionocp=1; codigoPostal=8400; Id-Sucursal-Super=4" });
    await moved.load([item("2270")], {}, { postalCode: "9410" });
    expect(moved.branchSet).toEqual(["9410:4"]);
  });

  it("a postal code without a supermarket leaves the site's branch alone (it would clear it)", async () => {
    const s = site([], { supermarket: false });
    expect(await s.load([item("2270")], {}, { postalCode: "1425" })).toEqual([expect.objectContaining({ type: "done", added: 1 })]);
    expect(s.branchSet).toEqual([]);
    expect(s.document.cookie).not.toContain("seleccionocp");
  });

  it("a cart that doesn't answer is an error, not a loaded cart", async () => {
    expect(await site([], { down: true }).load([item("2270")])).toEqual([{ qc: "r1", type: "error" }]);
  });

  it("never runs off the store's own page", async () => {
    const s = site();
    expect(await s.load([item("2270")], {}, { hostname: "www.laanonima.com.ar.evil.example" })).toEqual([{ qc: "r1", type: "wrong-host" }]);
    expect(s.calls).toEqual([]);
  });

  it("opens the site on the branch of the postal code, the site's own way, only where it has a supermarket", () => {
    expect(laAnonimaSite("9410", true).home).toBe("https://www.laanonima.com.ar/?cp=9410");
    // Not known yet, or no supermarket there: the plain home, and the script chooses the branch.
    expect(laAnonimaSite("9410").home).toBe("https://www.laanonima.com.ar/");
    expect(laAnonimaSite().home).toBe("https://www.laanonima.com.ar/");
    expect(laAnonimaSite("84; x", true).home).toBe("https://www.laanonima.com.ar/");
  });

  it("the WebView stays on the store and its account pages; nothing else takes the screen without a tap", () => {
    const st = laAnonimaSite("8400");
    expect(st.isOwn("https://www.laanonima.com.ar/carrito")).toBe(true);
    expect(st.isOwn("https://micuenta.laanonima.com.ar/login")).toBe(true);
    expect(st.isOwn("https://www.laanonima.com.ar.evil.example/")).toBe(false);
    expect(st.navigation({ url: "https://evil.example/login" })).toBe("block");
    expect(st.navigation({ url: "https://evil.example/", navigationType: "click" })).toBe("browser");
    expect(st).toMatchObject({ needsLogin: false, repeatAdds: false, host: "www.laanonima.com.ar" });
  });
});
