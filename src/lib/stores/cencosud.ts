// Jumbo, Disco and Vea (Cencosud). They search like any VTEX chain (vtex.ts), but since they moved their
// checkout to checkout.<chain>.com.ar every www /checkout/* URL redirects to the home page: VTEX's cart link
// opens an empty cart (found 2026-12-09). VTEX's cart API still answers on www without an account, and it is the
// one the site's own minicart reads, so the list is loaded from inside the site. The account is only asked for
// by «Comprar ahora», on the site.
// ⚠️ UNVERIFIED with a real account: that the cart survives the login.

import type { StoreId } from "../types";
import { hostOf, MAX_NAME, siteNavigation, type StoreCartItem, type StoreSite } from "./site";
import { VTEX_STORES } from "./vtex";

const NAMES = { jumbo: "Jumbo", disco: "Disco", vea: "Vea" } as const;
export type CencosudStoreId = keyof typeof NAMES;

export function isCencosud(s: StoreId): s is CencosudStoreId {
  return s in NAMES;
}

/**
 * Script for WebView.injectJavaScript, run in the chain's own page: puts the list in the site's anonymous cart
 * and reports what the store says is in it. Adding an item that is already there raises it to the amount asked (it
 * doesn't pile up, and it doesn't lower it either), so loading twice is harmless. A second call brings down or takes
 * out what an earlier load put in (`before`) and the list wants less of, or not at all, and only while it is still at
 * the amount we put: what the person added or changed on their own stays.
 */
export function buildCencosudInjection(store: CencosudStoreId, items: StoreCartItem[], runId: string, before: Record<string, number> = {}): string {
  const { host, sc } = VTEX_STORES[store];
  const rows = items.map((i) => [i.skuId, Math.max(1, Math.round(i.qty)), i.sellerId ?? "1", i.name.slice(0, MAX_NAME)]);
  return `(function(){
var ID=${JSON.stringify(runId)};
function post(m){m.qc=ID;try{window.ReactNativeWebView.postMessage(JSON.stringify(m))}catch(e){}}
if(location.hostname!==${JSON.stringify(host)}){post({type:'wrong-host'});return}
if(window.__qcRunning){post({type:'busy'});return}
window.__qcRunning=true;
var it=${JSON.stringify(rows)},before=${JSON.stringify(before)},BASE='/api/checkout/pub/orderForm',SC='?sc=${sc}';
async function call(path,body){var r=await fetch(BASE+path+SC,{method:body?'POST':'GET',credentials:'include',headers:{'Content-Type':'application/json',Accept:'application/json'},body:body?JSON.stringify(body):undefined});if(!r.ok)throw new Error(String(r.status));return r.json()}
(async function(){
try{
var of=await call(''),cart='/'+of.orderFormId+'/items',want={},had={};
it.forEach(function(r){want[r[0]]=r[1]});
(of.items||[]).forEach(function(x){had[x.id]=(had[x.id]||0)+x.quantity});
of=await call(cart,{orderItems:it.map(function(r){return{id:r[0],quantity:r[1],seller:r[2]}}),noSplitItem:true});
var fix=[];
(of.items||[]).forEach(function(x,i){var w=want[x.id]||0;if(x.quantity===before[x.id]&&x.quantity>w)fix.push({index:i,quantity:w})});
if(fix.length)of=await call(cart+'/update',{orderItems:fix,noSplitItem:true});
var have={},ok=0,bad=[],loaded={},extra=0;
(of.items||[]).forEach(function(x){if(!want[x.id])extra++;if(x.availability==='available')have[x.id]=(have[x.id]||0)+x.quantity});
it.forEach(function(r){var h=have[r[0]]||0,w=had[r[0]]||0;if(h>w||(h&&w===before[r[0]]))loaded[r[0]]=h;if(h>=r[1])ok++;else bad.push(h?r[3].slice(0,50)+' (entraron '+h+' de '+r[1]+')':r[3])});
post({type:'done',added:ok,total:it.length,failed:bad,loaded:loaded,extra:extra});
}catch(e){post({type:'error'})}finally{window.__qcRunning=false}
})();
})();true;`;
}

export function cencosudSite(store: CencosudStoreId): StoreSite {
  const { host } = VTEX_STORES[store];
  // The apex redirects to www; the checkout is where «Comprar ahora» goes after the login.
  const hosts = [host, host.replace(/^www\./, ""), host.replace(/^www\./, "checkout.")];
  const home = `https://${host}/`;
  return {
    id: store,
    short: NAMES[store],
    home,
    host,
    needsLogin: false,
    payHint: "abrí el carrito y tocá «Comprar ahora». Entrá con código o contraseña, no con Google.",
    repeatAdds: false,
    isOwn: (url) => hostOf(url) !== null && hosts.includes(hostOf(url)!),
    navigation: (req) => siteNavigation(req, hosts),
    load: (items, runId, before) => buildCencosudInjection(store, items, runId, before),
    // The site's minicart reads the cart when the page loads.
    afterLoad: "location.reload();true;",
    showCart: `(function(){var b=document.querySelector('[class*="minicart-2-x-openIconContainer"] button');if(b)b.click();else location.href=${JSON.stringify(home)}})();true;`,
  };
}
