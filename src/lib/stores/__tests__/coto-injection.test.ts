// The script injected into coto.com.ar, actually run (in a vm, with the page's fetch faked): it sends the
// session confirmation the site's own calls carry, asks for a new one once after a 409, and the number
// never reaches the app.

import vm from "node:vm";
import { buildCotoInjection } from "@/lib/stores/coto";

const CONF = "-4783350009971332286"; // doesn't fit a JS safe integer: must travel as text

function run(script: string, respond: (url: string, n: number) => { status: number; body: string }, hostname = "www.coto.com.ar") {
  const posted: Record<string, unknown>[] = [];
  const calls: string[] = [];
  const fetch = async (url: string) => {
    calls.push(url);
    const { status, body } = respond(url, calls.length);
    const res = { status, ok: status >= 200 && status < 300, redirected: false, url, headers: { get: () => "application/json" }, text: async () => body, json: async () => JSON.parse(body), clone: () => res };
    return res;
  };
  const window: Record<string, unknown> = { ReactNativeWebView: { postMessage: (m: string) => posted.push(JSON.parse(m)) } };
  const storage = { getItem: () => null };
  vm.runInNewContext(script, { window, location: { hostname }, fetch, sessionStorage: storage, localStorage: storage, encodeURIComponent, JSON, String });
  return { posted, calls, settle: () => new Promise((r) => setTimeout(r, 20)) };
}

const items = [{ skuId: "sku1", productId: "prod1", qty: 2, name: "Leche" }] as never;

it("adds pushSite and the page's confirmation number to the add-to-cart call", async () => {
  const t = run(buildCotoInjection(items, "r1"), (url) => (url.includes("SessionConfirmation") ? { status: 200, body: `{"sessionConfirmationNumber":${CONF}}` } : { status: 200, body: "{}" }));
  await t.settle();
  expect(t.calls[1]).toContain(`addOrRemoveItemToOrderV2?pushSite=CotoDigital&_dynSessConf=${CONF}`);
  expect(t.posted.at(-1)).toMatchObject({ type: "done", added: 1, total: 1 });
  expect(JSON.stringify(t.posted)).not.toContain(CONF.slice(1));
});

it("after a 409 asks for a new number and tries that product once more", async () => {
  let adds = 0;
  const t = run(buildCotoInjection(items, "r1"), (url) => {
    if (url.includes("SessionConfirmation")) return { status: 200, body: `{"sessionConfirmationNumber":${CONF}}` };
    return ++adds === 1 ? { status: 409, body: "{}" } : { status: 200, body: "{}" };
  });
  await t.settle();
  expect(adds).toBe(2);
  expect(t.posted.at(-1)).toMatchObject({ type: "done", added: 1 });
});

it("still tries without a number, and never fetches off Coto", async () => {
  const t = run(buildCotoInjection(items, "r1"), (url) => (url.includes("SessionConfirmation") ? { status: 500, body: "" } : { status: 200, body: "{}" }));
  await t.settle();
  expect(t.calls.at(-1)).toMatch(/V2\?pushSite=CotoDigital$/);

  const away = run(buildCotoInjection(items, "r1"), () => ({ status: 200, body: "{}" }), "www.coto.com.ar.evil.example");
  await away.settle();
  expect(away.calls).toEqual([]);
  expect(away.posted).toEqual([expect.objectContaining({ type: "wrong-host" })]);
});
