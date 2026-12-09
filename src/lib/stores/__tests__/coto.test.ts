import { cotoImage, cotoNavigation, isCotoUrl } from "../coto";
import { parseCartMessage } from "../site";

const ID = "run12345";
const msg = (m: Record<string, unknown>) => JSON.stringify({ qc: ID, ...m });

describe("parseCartMessage", () => {
  it("accepts the messages our scripts send", () => {
    expect(parseCartMessage(msg({ type: "session", loggedIn: true }), ID)).toEqual({ qc: ID, type: "session", loggedIn: true });
    expect(parseCartMessage(msg({ type: "session", loggedIn: null }), ID)).toEqual({ qc: ID, type: "session", loggedIn: null });
    expect(parseCartMessage(msg({ type: "progress", done: 2, total: 5, added: 1, failed: ["Leche"] }), ID, 5)).toEqual({ qc: ID, type: "progress", done: 2, total: 5, added: 1, failed: ["Leche"] });
    expect(parseCartMessage(msg({ type: "done", added: 4, total: 5, failed: ["Leche"] }), ID, 5)).toEqual({ qc: ID, type: "done", added: 4, total: 5, failed: ["Leche"] });
    expect(parseCartMessage(msg({ type: "done", added: 1, total: 1, failed: [], loaded: { 12: 3 }, extra: 2 }), ID, 1)).toEqual({ qc: ID, type: "done", added: 1, total: 1, failed: [], loaded: { 12: 3 }, extra: 2 });
    // A page script's junk in the optional fields is dropped.
    expect(parseCartMessage(msg({ type: "done", added: 1, total: 1, failed: [], loaded: { a: "x" }, extra: -1 }), ID, 1)).toEqual({ qc: ID, type: "done", added: 1, total: 1, failed: [] });
    expect(parseCartMessage(msg({ type: "login", at: 0, added: 0, failed: [] }), ID, 5)).toEqual({ qc: ID, type: "login", at: 0, added: 0, failed: [] });
    expect(parseCartMessage(msg({ type: "busy" }), ID)).toEqual({ qc: ID, type: "busy" });
    expect(parseCartMessage(msg({ type: "wrong-host" }), ID)).toEqual({ qc: ID, type: "wrong-host" });
  });

  it("drops unknown fields", () => {
    const raw = `{"qc":"${ID}","type":"done","added":1,"total":1,"failed":[],"extra":{"evil":true},"__proto__":{"polluted":1}}`;
    const m = parseCartMessage(raw, ID, 1);
    expect(m).toEqual({ qc: ID, type: "done", added: 1, total: 1, failed: [] });
    expect(Object.keys(m!)).toEqual(["qc", "type", "added", "total", "failed"]);
  });

  it("ignores other runs, garbage and unknown types", () => {
    expect(parseCartMessage(msg({ type: "busy" }), "otro")).toBeNull();
    expect(parseCartMessage("not json", ID)).toBeNull();
    expect(parseCartMessage("null", ID)).toBeNull();
    expect(parseCartMessage("[1,2]", ID)).toBeNull();
    expect(parseCartMessage(42, ID)).toBeNull();
    expect(parseCartMessage(msg({ type: "pwn" }), ID)).toBeNull();
    expect(parseCartMessage(msg({ type: "session", loggedIn: "yes" }), ID)).toBeNull();
  });

  // A page script on coto.com.ar can read the run id and post with it.
  it.each([
    ["failed as a number (the spread used to crash the screen)", { type: "done", added: 0, total: 5, failed: 5 }],
    ["failed with non-strings", { type: "done", added: 0, total: 2, failed: [{}, 1] }],
    ["more failures than items left", { type: "done", added: 4, total: 5, failed: ["a", "b"] }],
    ["a huge name", { type: "done", added: 0, total: 1, failed: ["x".repeat(500)] }],
    ["a fake total", { type: "done", added: 12, total: 12, failed: [] }],
    ["added over the total", { type: "done", added: 6, total: 5, failed: [] }],
    ["a fractional count", { type: "done", added: 1.5, total: 5, failed: [] }],
    ["a negative count", { type: "done", added: -1, total: 5, failed: [] }],
    ["a count as text", { type: "done", added: "5", total: 5, failed: [] }],
    ["progress past the total", { type: "progress", done: 6, total: 5, added: 0, failed: [] }],
    ["progress with more added than done", { type: "progress", done: 1, total: 5, added: 2, failed: [] }],
    ["progress at zero", { type: "progress", done: 0, total: 5, added: 0, failed: [] }],
    ["login past the total", { type: "login", at: 9, added: 0, failed: [] }],
    ["login with more added than tried", { type: "login", at: 1, added: 2, failed: [] }],
  ])("rejects %s", (_, m) => {
    expect(parseCartMessage(msg(m), ID, 5)).toBeNull();
  });

  it("without a run total, still caps counts and lists", () => {
    expect(parseCartMessage(msg({ type: "done", added: 0, total: 1e9, failed: [] }), ID)).toBeNull();
    expect(parseCartMessage(msg({ type: "done", added: 0, total: 3, failed: ["a", "b", "c"] }), ID)).not.toBeNull();
  });
});

describe("isCotoUrl", () => {
  it.each(["https://www.coto.com.ar/", "https://www.coto.com.ar/carrito", "https://coto.com.ar/x"])("trusts %s", (url) => {
    expect(isCotoUrl(url)).toBe(true);
  });
  it.each([
    "http://www.coto.com.ar/",
    "https://evil.example/@www.coto.com.ar/",
    "https://evil.example#@www.coto.com.ar",
    "https://evil.example\\@www.coto.com.ar/",
    "https://www.coto.com.ar.evil.example/",
    "https://micuenta.coto.com.ar/",
    "https://cotodigital3.com.ar/",
    undefined,
    "about:blank",
  ])("does not trust %p", (url) => {
    expect(isCotoUrl(url)).toBe(false);
  });
});

describe("cotoNavigation", () => {
  const top = (url: string, navigationType = "other") => cotoNavigation({ url, isTopFrame: true, navigationType });
  const frame = (url: string) => cotoNavigation({ url, isTopFrame: false, navigationType: "other" });

  it("loads Coto in the top frame, including the old domains that redirect to it", () => {
    expect(top("https://www.coto.com.ar/")).toBe("load");
    expect(top("https://www.coto.com.ar/carrito", "click")).toBe("load");
    expect(top("https://coto.com.ar/", "formsubmit")).toBe("load");
    expect(top("https://www.cotodigital3.com.ar/sitios/cdigi/productos/x")).toBe("load");
    expect(top("about:blank")).toBe("load");
  });

  it("a tapped link off Coto opens in the in-app browser; other hosts never take the top frame without a tap", () => {
    expect(top("https://www.instagram.com/cotodigital", "click")).toBe("browser");
    // A script on the page redirecting to a lookalike must not load inside the Coto screen.
    expect(top("https://www.coto.com.ar.cuenta-verificacion.example/login", "other")).toBe("block");
    expect(top("https://pagos.example/3ds", "other")).toBe("block");
    expect(top("https://pagos.example/checkout", "formsubmit")).toBe("block");
    // …but those pages are never trusted: scripts and messages only run on Coto's hosts.
    expect(isCotoUrl("https://evil.example/@www.coto.com.ar/")).toBe(false);
    expect(top("http://www.coto.com.ar/")).toBe("block");
    expect(top("http://pagos.example/", "other")).toBe("block");
  });

  it("iframes may load http(s) and blank documents, nothing else", () => {
    expect(frame("https://www.google.com/recaptcha/enterprise/anchor?k=x")).toBe("load");
    expect(frame("https://ads.example/frame")).toBe("load");
    expect(frame("about:blank")).toBe("load");
    expect(frame("itms-apps://apps.apple.com/app/id1")).toBe("block");
    expect(frame("whatsapp://send?text=hola")).toBe("block");
    expect(frame("quecomo://empezar")).toBe("block");
    expect(frame("data:text/html,<h1>x</h1>")).toBe("block");
  });

  it("system schemes open only on a tap in the top frame", () => {
    expect(top("tel:08001234567", "click")).toBe("system");
    expect(top("mailto:ayuda@coto.com.ar", "click")).toBe("system");
    expect(top("whatsapp://send?phone=541100000000", "click")).toBe("system");
    expect(top("itms-apps://apps.apple.com/app/id1", "click")).toBe("system");
    expect(top("tel:08001234567", "other")).toBe("block");
    expect(top("itms-apps://apps.apple.com/app/id1", "other")).toBe("block");
    expect(top("quecomo://empezar?paso=super", "click")).toBe("block");
    expect(top("javascript:alert(1)", "click")).toBe("block");
    expect(top("data:text/html,x", "click")).toBe("block");
  });

  it("Coto popups stay in the WebView (where the login is); others go to the browser", () => {
    expect(cotoNavigation({ url: "https://www.coto.com.ar/legales", popup: true })).toBe("load");
    expect(cotoNavigation({ url: "https://evil.example/", popup: true })).toBe("browser");
    expect(cotoNavigation({ url: "whatsapp://send?text=x", popup: true })).toBe("block");
    expect(cotoNavigation({ url: "http://evil.example/", popup: true })).toBe("block");
  });
});

describe("cotoImage", () => {
  const large = "https://static.cotodigital3.com.ar/sitios/fotos/large/00571900/00571989.jpg";
  it("uses the 150 px packshot for a list row (36 pt at 3x) and keeps the 500 px one for the sheet", () => {
    expect(cotoImage(large, 108)).toBe("https://static.cotodigital3.com.ar/sitios/fotos/medium/00571900/00571989.jpg");
    expect(cotoImage(large, 204)).toBe(large);
  });
  it("leaves other stores' images alone", () => {
    const vtex = "https://carrefourar.vtexassets.com/arquivos/ids/884562-216-216/x.jpg";
    expect(cotoImage(vtex, 108)).toBe(vtex);
  });
});
