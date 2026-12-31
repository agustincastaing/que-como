# Qué Como: system design

Native app (Expo SDK 58, React Native 0.88, Expo Router) with no accounts and no backend for user data.

## 1. What it solves

The person answers a short onboarding (who eats, budget, allergies, diet, dislikes, cooking time, meals and days, payment methods, supermarket) and the app decides **what is eaten each day** and builds **the cart with real products and prices** from the chosen supermarket. After that, any dish can be swapped with a tap, or taken out of every week to come (and added back from Vos), and the cart can be sent to the supermarket.

## 2. Overview

```
┌──────────────────────────────── Phone (iOS / Android) ────────────────────────────────┐
│ Onboarding ─► Profile (AsyncStorage)                                                   │
│      │                                                                                 │
│      ▼                                                                                 │
│ planner.generatePlan()  (pure, deterministic)                                          │
│      │                                                                                 │
│      ▼                                                                                 │
│ Weekly plan ─► estimateCart() ─► resolveCart()  ── native fetch, no CORS ──┐           │
│ Cart: lines, alternatives, total vs. budget          6 h TtlCache per device│           │
│ Last cart kept (readable offline)                    ├─ Coto: Constructor.io            │
│ Local reminders (expo-notifications)                 └─ VTEX: Intelligent Search        │
│ Handoff: VTEX link (Linking) · Coto, Cencosud in the app (WebView + injection)         │
│ Promos engine ◄─ promos feed (downloaded, else the bundled snapshot)                   │
└────────────────────────────────────────────────────────────────────────────────────────┘
     Static catalog: src/data/recipes.json (50) · ingredients.json (77) · image-credits.json
```

- **Everything runs on the phone.** The planner is pure and fast (< 5 ms). The supermarket adapters use native `fetch`, which has no CORS, so no proxy server is needed. Each device has its own cache and its own IP, so there is no single proxy a chain could block for everyone.
- **No database.** Profile, plan, past weeks, cart adjustments, the last carts and hand-picked products live in AsyncStorage (`src/lib/app-state.ts`, `src/lib/cart-client.ts`, `src/lib/stores/index.ts`).
- **One remote file the project owns.** The bank-promos feed is a static JSON built by `services/promos` (section 6).

## 3. Modules

| File | Responsibility |
|---|---|
| `src/lib/types.ts` | Domain types: `Ingredient`, `Recipe`, `Profile`, `Plan`, `PlannedMeal`, `CartLineEstimate`. |
| `src/lib/planner.ts` | Eligibility, scoring per slot, budget fitting, swap, cart consolidation into packs. |
| `src/lib/catalog.ts` | Loads the catalog and the photo credits. Photos live in `assets/recipes` and are mapped in `recipe-images.ts`. |
| `src/lib/stores/{coto,vtex}.ts` | One adapter per platform → a normalized `StoreProduct`. Coto's also builds the script that loads the cart inside the app. |
| `src/lib/stores/match.ts` | Ingredient → product: relevance (aisle, trap words, right animal, core noun) and the lowest cost that covers the quantity. |
| `src/lib/cart.ts` | Resolves the whole cart in parallel (6 concurrent, capped at 80 lines, stops if the store fails twice in a row) and builds the handoff. |
| `src/lib/cart-client.ts` | `useCart`: builds the request from the plan and the adjustments, caches per request and keeps the last carts. |
| `src/lib/cart-compare.ts` | Prices the same cart at other chains and decides when a "cheapest" claim can be backed. |
| `src/lib/pantry.ts` | Pantry: what is at home per ingredient (optional quantity and since when), expiry, how much it takes off the cart and what is left over from each week's packs (`carryOver`). |
| `src/lib/weeks.ts` | Weekly cycle: history (last 8 weeks), when to offer "Planear la que viene", where the next week starts and which cart adjustments reset. |
| `src/lib/promos/` | Bank and wallet promos: feed download and validation, matching against the person's payment methods, and the savings engine. |
| `src/lib/analytics/` | Anonymous usage events over HTTP to Mixpanel (no SDK): typed catalog, persisted queue, off without a token, in development or with the switch off. See `ANALITICA.md`. |
| `src/lib/notifications.ts` | Local reminders (opt-in from Semana, the handoff or Vos): asks for permission, keeps what is scheduled in line with the plan, the shopping and the promos. |
| `src/lib/reminder-schedule.ts` | Which reminders and when. One a day at most, four a week; what already went out is logged (`que-como:reminders-log`), so opening the app again never adds a second one to a day. |
| `src/app/` | Routes (Expo Router). Screens live in `src/features/`. |
| `scripts/validate-catalog.mjs` | Catalog safety checks (allergens, diets, ids). |
| `scripts/probe-stores.mjs` | Supermarket endpoint probe (diagnostics). |

## 4. The planner

Input: a `Profile` and the catalog. Output: a `Plan` (a list of `PlannedMeal` per day and meal, with servings).

1. **Hard filter** (`isEligible`): compatible diet, none of the allergens to avoid, no rejected proteins or ingredients. A recipe's allergens are derived from its ingredients and checked by `validate-catalog.mjs`: an allergen error is a safety bug.
2. **Slots**: days × meals. With "cook once, eat twice", tomorrow's lunch comes from tonight's dinner (dinner is cooked ×2 and lunch adds nothing to the cart).
3. **Greedy scoring per slot** with a seeded RNG (a plan can be regenerated from its `seed`):
   - cooking time against the preference (looser at the weekend; oven and long dishes score higher on Saturday and Sunday);
   - variety: never the same dish, the same protein never two days running, at most twice a week, and no two dishes with the same main ingredient;
   - an omnivore week includes animal protein; a pescetarian one includes fish;
   - **ingredient reuse** (less waste; weighs more in small households, where pack rounding hurts);
   - **perishables early** (meat and fish count as freezable);
   - kids → dishes tagged `para-chicos`;
   - **budget**: cost per serving against the target. Going over is penalized hard; landing well under is penalized lightly, so a generous budget buys better dishes;
   - **pantry** (`pantry`, from `planFor`): a dish that uses something already at home gets +0.6 per ingredient, and +0.6 more if it expires within 4 days (only on the days it is still good), capped at +1.5 per dish. Quantities are spent as dishes are picked; an item marked without a quantity ("I have enough") only pulls when it is about to expire. Soft on purpose, like reuse;
   - **variety across weeks**: a dish loses 10 points if it was on last week, then 6, 4 and 2 for two, three and four weeks ago (`RECENT_PENALTY`, from `history`). Last week's outweighs every other soft rule except the household's time limit and not cooking a dish once its ingredients have gone off, and the budget pass counts it too, so trimming the week doesn't bring back the same cheapest dish every time. If a week still brings back last week's dishes, one without them is tried; if history makes it go over the budget, it is planned without history. «Lo más barato posible» is the exception: there price decides, and a week that avoids them stays only while the other isn't 10 % cheaper. Soft on purpose: with a small pool (vegan has 6 recipes) it repeats anyway, and Semana says why (`smallPoolRepeats`).
4. **Budget fitting** (`fitBudget`): if the estimated cart exceeds the budget, it swaps the most expensive dish for one at least 20 % cheaper, up to 12 times.
5. **Repeating a week** (`prefer`): the requested dishes get +20 and are placed with the usual rules; the ones that can no longer be eaten are left out and the gaps are filled as usual. It skips budget fitting, which would swap them.
6. **Estimated cart** (`estimateCart`): sums per ingredient and rounds to real packs (weighed items to a multiple of 100 g), with the estimated price. It gives the instant total and is the fallback when the supermarket fails. Pantry items are subtracted before rounding (`estimateFor`): a line disappears only when the pantry covers it.
7. **New week** (`tweaksForNewWeek`): the pantry loses what the week used and what expired, and gains what was left over from the packs (bought − needed, from the real supermarket cart when there is one, else from the estimate), dated the day the week started. Of what was added by hand to the list (`tweaks.extras`, `src/lib/extras.ts`), what was ticked goes and the rest stays.

## 5. Supermarket integration

Endpoints, fields and quirks: [`DATA-SOURCES.md`](DATA-SOURCES.md).

| Supermarket | Search and price | Cart handoff |
|---|---|---|
| **Coto Digital** | Constructor.io (`ac.cnstrc.com`), price per branch (default 200 = online). `listPrice` is the shelf price; `formatPrice` is per kg or litre. Weighed items in 250 g steps. | The cart requires a login. The app opens **coto.com.ar inside a WebView**; the person signs in on Coto's page and a native button injects the add-to-cart calls into that session, with progress and a retry for whatever is missing. Not yet verified end to end with a real account. Also: copy or share the list. |
| **Carrefour, Día, ChangoMás** (VTEX) | Intelligent Search from the phone; `regionId` from the postal code. | **Deep link** `/checkout/cart/add?sku&qty&seller&sc`, verified anonymously. `buildVtexCartLink` works around Carrefour's parameter-order quirk. |
| **Jumbo, Disco, Vea** (VTEX, Cencosud) | The same, with `sc` per chain (Jumbo 32, Disco 33, Vea 34). | Their deep link opens an empty cart since they moved their checkout. The app opens **their site inside a WebView** and loads the anonymous cart through VTEX's cart API; the account is only asked for to pay. |
| **La Anónima** (its own platform) | Its results page (`/buscar/<term>`, HTML), read from each product's add-to-cart button; price and stock per branch, from the postal code (`api.laanonima.com.ar/sucursal/<cp>`, cookie `Id-Sucursal-Super`). Weighed items in the site's own steps. | An anonymous cart: the app opens **its site inside a WebView** and loads it with the site's own `PUT /carrito/super/articulo/<id>`; the store asks for the account to pay. |

**Ingredient → product matching** (`match.ts`):
1. Search with up to 3 of the ingredient's `searchTerms`.
2. Discard: non-food aisles, trap words ("rebozado", "dulce de leche", "deshidratado"…), another animal in meat cuts, and products missing the core noun.
3. Score relevance: tokens, whether the name starts with the term, and whether the aisle matches the category.
4. Among the relevant ones, pick **the one that covers the quantity at the lowest cost**, with a small penalty for waste. Cart units depend on the product type (pack, weighed with `unitMultiplier`, units).
5. Return 4 alternatives so the person can change brand or size.

Whatever has no match keeps the catalog's estimated price and is marked as not found.

**Comparison** (`cart-compare.ts`, `ComparePrefetch`): once the current store's list is ready, the same cart is resolved at two other chains in the background, and at the rest when the person taps "Comparar". A "cheapest" claim is only made over the products every compared store found, and only when they are at least 80 % of the cart.

## 6. Bank and wallet promos

Full design: [`PROMOS.md`](PROMOS.md).

- **The feed.** `services/promos` scrapes each chain's and wallet's public promotions page on a timer, validates every figure against the source text and publishes one static JSON (`src/lib/promos/types.ts` is the contract). It has its own README.
- **On the phone** (`src/lib/promos/feed.ts`): the last feed downloaded, else the snapshot bundled with the app (`src/data/promos-snapshot.json`). It is refreshed at launch and after 6 h in the background, with `If-None-Match`. The feed is sanitized before use (`feed-schema.ts`), and figures stop being shown 72 h after it was generated.
- **The engine** (`src/lib/promos/engine.ts`): for each day × store × payment method the person has, what the week's cart costs after the promo. It takes out the aisles a promo excludes, applies minimums and caps, and only counts promos with medium or high confidence. Pure and deterministic, like the planner.

## 7. Data

- **Recipes** (50, everyday Argentine cooking) with servings for 1 adult, steps written with voseo, tags, times and relative cost.
- **Ingredients** (77) with a typical pack, search terms, an estimated price calibrated against Carrefour (see `src/data/PRICES.md`; the app prefers the weekly estimates feed the Pi publishes, `src/lib/estimates.ts`) and shelf life.
- **Photos**: 50 photos under the Pexels License, with author and source in `image-credits.json`.

## 8. Risks and open decisions

- **Coto has no anonymous cart.** The in-app handoff depends on Coto's internal add-to-cart endpoint and has not been verified with a real account.
- **Supermarket terms of use.** The app only uses public search with a cache and low volume; each chain's terms should be reviewed before a wide launch.
- **Regional prices.** Carrefour varies by postal code and Coto by branch. The onboarding asks for the postal code.
- **Matching is heuristic.** `scripts/eval-matching.mjs` resolves the whole catalog per chain; fixes go into the data as `searchTerms`.
- **Small catalog** (50 recipes): enough for an MVP; retention needs several hundred, and a pipeline for adding recipes with human review.

## 9. Ideas for later

1. Optional accounts with sync, and plans shared by a household.
2. Fallback prices from the public SEPA dataset (CC-BY, per branch and EAN).
3. Cross-checking gluten-free products against ANMAT's official list by EAN.
4. A larger recipe catalog, validated with `validate-catalog`.
