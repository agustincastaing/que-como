# Data sources

Qué Como has no backend of its own for prices. The phone asks each supermarket directly, and a small pipeline (`services/promos`) builds a static JSON file with bank and wallet promotions. This document describes what the code does with those sources. The design of the promotions feature is in [PROMOS.md](PROMOS.md).

Qué Como is not affiliated with any supermarket, bank or wallet (`NOT_AFFILIATED` in `src/lib/legal.ts`). Names and logos belong to their owners.

## Principles

- **The endpoints the websites use.** Prices come from the product search that each store's website calls from a browser (`src/lib/stores/coto.ts`, `src/lib/stores/vtex.ts`). For the VTEX chains the app also calls the public region lookup when there is a postal code.
- **No checkout and no credentials.** The app never places an order or pays, and it has no login of its own. For Coto, Jumbo, Disco and Vea, the person signs in on the store's own page inside a web view (`src/features/cart/store-cart.tsx`).
- **Per-device cache.** Search answers are kept in memory for 6 hours (`cache` in `src/lib/stores/index.ts`), and region ids for 24 hours (`regionCache` in `vtex.ts`). A priced cart line, also saved on the phone, counts as fresh for 8 hours (`FRESH_TTL` in `src/lib/cart-client.ts`). Identical searches in flight share one request (`inflight` in `stores/index.ts`).
- **Bounded volume.** At most 80 ingredient lines are looked up per cart (`MAX_CART_LINES` in `src/lib/cart.ts`), with up to 3 search terms each. A cart resolves 6 lines at a time (`resolveCart`), or 2 for background comparison carts (`BACKGROUND_CONCURRENCY` in `cart-client.ts`). After 2 consecutive failed calls the request stops asking that store (`MAX_STORE_ERRORS`). Each call times out after 12 seconds (`REQUEST_TIMEOUT_MS` in `src/lib/stores/util.ts`).
- **User-Agent.** Store searches from the app are the same requests the stores' sites make, with a browser User-Agent (`UA` in `stores/util.ts`); Coto searches also carry `i=que-como`. The promotions pipeline, which runs unattended, identifies itself (`USER_AGENT` in `services/promos/src/lib/http.ts`):
  `Mozilla/5.0 (compatible; QueComoPromos/1.0; +https://github.com/agustincastaing/que-como)`
- **robots.txt in the pipeline.** Before each request the pipeline checks the host's `Disallow` rules for `*` and for its own agent, and refuses a disallowed path (`createHttp`, `parseRobots`, `robotsDisallows` in `http.ts`). If `robots.txt` cannot be read, no rules apply. The app has no crawler: it only searches for the lines of the person's own cart, in their store and in the two it compares against (see Bounded volume).

## Supermarkets

### Coto (search served by Constructor.io)

| | |
|---|---|
| Host | `ac.cnstrc.com` (search), `www.coto.com.ar` (product pages and cart) |
| Endpoint | `GET /search/<query>?key=…&c=cio-fe-web-coto&i=que-como&s=1&section=Products&num_results_per_page=…&pre_filter_expression={"name":"store_availability","value":"<branch>"}` |
| Branch | Three-digit branch id. The app uses the default, `200` (`COTO_DEFAULT_BRANCH`). The postal code is not used. |
| Name | `data.sku_display_name`, else `value` |
| Price | `data.price[]` entry for the branch, field `listPrice`; else `data.product_list_price` |
| List price | The same shelf price, before any single-unit offer |
| Unit | `formatPrice` per `data.product_format` (`Kilo`, `Litro`, `Unidad`); weighables from `product_weighable` or `product_unit_of_measure` |
| Stock | Whether the branch is in `data.store_availability` (no quantity) |

The `key` in `coto.ts` is the public client key that Coto's website ships to every browser.

Quirks the adapter handles:

- `listPrice` is the price of the item, while `formatPrice` is the price per kg, litre or unit (`normalizeCoto`).
- An offer that applies to one unit lowers the price. Multi-buy offers (3x2, second unit discounted) are shown as a label only (`parseDiscountPrice`).
- Weighables are priced per kg and bought in 250 g steps (`COTO_WEIGHT_STEP_KG`).
- Pack size is parsed from the product name (`parseContent` in `util.ts`).
- Small thumbnails use the smaller image path (`cotoImage`).

### VTEX chains

| Chain | Host | Sales channel (`sc`) |
|---|---|---|
| Carrefour | `www.carrefour.com.ar` | 1 |
| Día | `diaonline.supermercadosdia.com.ar` | 1 |
| Jumbo | `www.jumbo.com.ar` | 32 |
| Disco | `www.disco.com.ar` | 33 |
| Vea | `www.vea.com.ar` | 34 |
| ChangoMás | `www.masonline.com.ar` | 1 |

| | |
|---|---|
| Search | `GET /api/io/_v/api/intelligent-search/product_search/?query=…&count=…&page=1&locale=es-AR&hideUnavailableItems=true&sc=<sc>[&regionId=<id>]` |
| Region | `GET /api/checkout/pub/regions?country=ARG&postalCode=<cp>&sc=<sc>`; the first `id` is the `regionId`. If the lookup fails, the search runs without it. |
| Name | `productName` |
| Price | `commertialOffer.Price` times `unitMultiplier` of the first item |
| List price | `ListPrice`, else `PriceWithoutDiscount` |
| Unit | `measurementUnit` (`kg`, `l`, `lt`), else the size parsed from the name |
| Stock | `AvailableQuantity > 0` |

Quirks the adapter handles (`normalize` in `vtex.ts` unless noted):

- `Price` is per measurement unit, so a weighable's cart unit is `unitMultiplier` kg.
- Some chains return implausible list prices. A list price is used only when it is between `Price` and three times `Price`.
- The seller is the default one, else one with stock, else the first.
- Images are requested at thumbnail size (`vtexImage`).

### Both platforms

Store answers are treated as untrusted input. A response with an unexpected shape counts as a store failure (`parseCotoSearch`, `parseVtexSearch`), a bad product is skipped on its own (`normalizeEach`), and a product link is only kept if it is `https` on the store's own host (`storeUrl`).

## Cart handoff

### Carrefour, Día and ChangoMás (VTEX)

The app opens a deep link (`buildVtexCartLink`):

```
https://<host>/checkout/cart/add?sku=A&qty=01&seller=1&sku=B&qty=2&seller=1&sc=<sc>
```

Carrefour sorts query parameters alphabetically, which can separate each quantity from its product. The app emits items sorted by SKU and pads quantities with leading zeros so that both lists keep their order after sorting. The padding is harmless on the other chains. This relies on the items sharing one seller.

### Jumbo, Disco and Vea (VTEX, Cencosud)

The deep link stopped working for these: they moved their checkout to `checkout.<chain>.com.ar`, and every `www.<chain>.com.ar/checkout/*` URL now redirects to the home page with an empty cart (found 2026-12-09). VTEX's cart API still answers without an account on `www`, and it is the cart the site's own header shows, so the app opens the site in a web view (`store-cart.tsx`) and a native button injects the load (`buildCencosudInjection` in `cencosud.ts`):

1. `GET /api/checkout/pub/orderForm?sc=<sc>` for the cart's id.
2. `POST /api/checkout/pub/orderForm/<id>/items?sc=<sc>` with the whole list. An item already there is raised to the amount asked (never piled up, never lowered).
3. `POST …/items/update` brings down or takes out what a previous load put in and the list wants less of, or not at all, while it is still at the amount we put: what the person added on their own is never touched.

Both answer with the cart: what the app reports is what the store says is in it.

The person pays with «Comprar ahora», which asks for their account. **Not yet verified with a real account: that the cart survives that login.** The app offers loading it again.

### Coto

Coto has no anonymous cart and no add-to-cart link, so the app shows `www.coto.com.ar` in a web view (`store-cart.tsx`):

1. The person signs in on Coto's page. The app does not read or store the password.
2. A native button injects a script that adds each product through the same endpoint the site calls, with the page's own session (`buildCotoInjection`). It stops when Coto asks for a login and resumes without repeating items already tried.
3. Scripts run and messages are accepted only on Coto's hosts, messages are validated field by field (`isCotoUrl`, `parseCartMessage`), and navigation away from Coto is restricted (`siteNavigation`).

The login stays in the web view's own storage. After the person erases their data in the app, it opens in a private session (`src/lib/coto-session.ts`).

**This flow is not yet verified end to end with a real Coto account.** The success response, decimal kilograms for weighables, the login detection and the cart route still need that test.

## Bank and wallet promotions

The pipeline reads what the public promotion pages are built from (`services/promos/src/adapters`), without logging in.

| Source id | What it provides |
|---|---|
| `coto` | Coto's online and in-store discount lists and their legal text |
| `carrefour` | Percentage, days, format and channel, dates and legal text |
| `dia` | Data embedded in the payment methods page; percentage and dates come from the text |
| `cencosud` | One document with the promotions of Jumbo, Disco and Vea |
| `changomas` | The same schema as Carrefour |
| `modo` | The monthly page of each supermarket promotion (days, channel, cap, minimum, participating banks). Its `robots.txt` disallows `/api/`, so the pipeline reads the pages. |
| `cuentadni` | Supermarket benefits of Cuenta DNI and their legal text |
| `bbva` | Supermarket benefits; used only to confirm other sources, never publishes on its own |

Deliberately not used (see `services/promos/README.md`):

- BNA's Semana Nación API: its `robots.txt` disallows it.
- Galicia: behind a web application firewall.
- Mercado Pago, Macro and Santander: no access.
- Banco Ciudad: its supermarket promotions already arrive through the Coto source.

Sources that do not allow reading are left out. Promotions from those banks and wallets appear only when a chain publishes them.

## Fallbacks

- **A store fails or has no match.** The line is priced with the catalog estimate (`estimateLineCost` in `cart.ts`) and kept apart from the store's total (`estimatedTotal`). Previously resolved lines stay on screen, including offline (`cart-client.ts`).
- **No promotions feed.** Each build ships a snapshot (`src/data/promos-snapshot.json`). The app uses the newer of the snapshot and the last downloaded feed, and refreshes it after 6 hours (`FEED_TTL_MS` in `src/lib/promos/feed.ts`).
- **Old feed.** After 72 hours (`STALE_AFTER_MS` in `src/lib/promos/types.ts`) the app shows no savings figures from it.
