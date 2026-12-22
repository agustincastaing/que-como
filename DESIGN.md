# Design: "Mesa"

The source of truth for the look is code: palette, type roles and radii in [`src/theme/tokens.ts`](src/theme/tokens.ts), motion in [`src/theme/motion.ts`](src/theme/motion.ts), primitives in [`src/components/ui/`](src/components/ui). This file explains the intent behind them. Product truth and voice live in [`PRODUCT.md`](PRODUCT.md).

## Overview

A white table with the food on it. White ground, near-black ink, one burnt-orange accent, and dish photography as the only real colour. One decision per screen. The app uses the platform's own chrome (native tab bar, sheets, alerts, haptics) and adds as little of its own as it can.

## Colour

| Token | Light | Dark | Used for |
|---|---|---|---|
| `enamel` | `#ffffff` | `#101114` | Ground |
| `enamelSunken` | `#f5f4f2` | see tokens | Cards that sit in the ground, pressed states |
| `ink` | `#15171b` | see tokens | Text, primary buttons, selection |
| `inkMuted`, `inkFaint` | `#565a62`, `#6e717a` | see tokens | Secondary text, metadata |
| `line` | `#e8e6e2` | see tokens | Hairlines between rows |
| `accent` | `#c2511d` | `#ef8b57` | Small labels, links, icons. Never a fill for large areas |
| `yema`, `albahaca`, `tomate` | yellow, green, red | see tokens | State only: warning, ok, danger |

Rules:

- **The accent is small.** It marks a label, a link or an icon. Primary actions are ink, not orange.
- **State colours always come with an icon and words.** An allergen or gluten conflict says what it is; it never relies on colour alone.
- **`cobalt` is a legacy name.** In the palette it is the primary action and selection colour, which is ink.
- Dark mode is a full palette, not an inversion: check `dark` in `tokens.ts` before adding a colour.

## Type

One family, Hanken Grotesk, in five weights. Text never sets a font size directly: every string goes through `<T v="role">` with a role from the scale.

| Role | Size / line | Used for |
|---|---|---|
| `priceXl` | 72 / 72 | The budget figure in onboarding |
| `display` | 40 / 41 | The welcome headline |
| `headline`, `question` | 32 | Screen titles and onboarding questions |
| `titleLg` | 24 / 27 | Dish name on a featured meal and on the recipe |
| `day`, `figure` | 20, 19 | Day headers, totals |
| `title` | 17 / 20 | Dish names in rows |
| `bodyLg`, `body`, `bodySm` | 17, 16, 15 | Running text. 16 is the floor for anything read at length |
| `label`, `meta` | 14, 13 | Buttons, chips, metadata |
| `caps` | 12, tracked, uppercase | Aisle and day labels, in the accent colour |

Money uses the `es-AR` format (`$ 52.380`) and tabular figures wherever numbers change in place.

## Shape and depth

- Radii: `xs` 6, `sm` 12, `md` 16, `lg` 20, `plate` 24, and `pill` for buttons and chips.
- **Hairlines, not shadows.** Lists are rows separated by a line, not stacks of cards.
- Touch targets are at least 44 pt (`HIT`) and 8 pt apart.

## Photography

Dish photos are the hero of every meal surface: natural light, real food, no text on top. A missing photo falls back to a designed empty plate (`EmptyPlate`), never to a grey box. Anything shown small uses the generated thumbnail (`<DishPhoto thumb>`).

## The table

The onboarding happens at one table (`src/features/table/`): a round checked cloth seen from above that stays on screen from the welcome to the moment the week is served.

- **Every answer changes what's on it.** Chairs and places for the household, then the dishes of the week the planner is building. A restriction only takes away the dishes it rules out, and the plate says why ("Tiene TACC") before it leaves.
- **What the answers add up to goes in the middle**, on white: how many dinners, what the week costs, how many recipes are left, the chosen store.
- **The cloth is the one large orange surface in the app.** It uses its own very light tokens (`cloth`, `clothCheck`, `clothStitch`), never `accent` itself, and it doesn't appear outside the onboarding and the generating screen.
- **The question comes first.** The table takes the room the question leaves (`tableRoom`): it shrinks on short phones and goes away for the keyboard and for the largest text sizes.
- **It ends in the app.** The plates fly from the table to their day in "Tu semana" and open into the dish's photo.

## Doodles

"Mesa" on its own is clean but cold, so it gets hand-drawn kitchen doodles (`src/components/ui/Doodle.tsx`).

- **One ink line**, slightly wobbly, with ends that don't quite close. Behind it, one soft orange blob printed off-register. Small touches of accent for steam and motion, yellow for yolk, lemon and coins, green only for leaves.
- **Objects, never characters.** A pot, a pan, a shopping cart, a receipt, a plate, a crossed-out ear of wheat, a clock, a mate, a wooden spoon. No faces, no smiling vegetables, no mascots.
- **Where:** the pot in the middle of the onboarding's table, one on each question edited from Vos, every empty state, the cart's total card, and the end of the week and of a recipe. One per screen at most, never on top of a dish photo.
- **Decorative only.** They are hidden from accessibility; the text next to them always says the same thing.

## Motion

Durations: press 140 ms, state change 220 ms, sheets and progress 360 ms, set-down 480 ms. Things that arrive ease out (`EASE_OUT_EXPO`); state changes use the standard curve. Doodle lines draw in once and steam breathes. On the table things move on springs, so an answer can interrupt the one before; it turns slowly on its own and under the finger on the welcome.

Every animation honours the system's Reduce Motion setting: with it on, everything is static.

## Do

- Let the dish photo be the largest thing on every meal surface, and keep text off it.
- Keep the budget and the total one glance away in the plan and in the cart.
- Pair every state colour with an icon and words.
- Keep touch targets at 44 pt or more, body text at 16 or more, and contrast at 4.5:1 or more (3:1 for large text and control edges).
- Write copy with voseo and follow the voice rules in `PRODUCT.md`.

## Don't

- Don't use orange, red or green as decoration; red, green and yellow are state colours.
- Don't wrap the plan or the cart in stacks of identical cards.
- Don't put eyebrows or kickers above headings ("TU PLAN" over "Tu semana").
- Don't use emoji or unicode glyphs as icons, and don't mix icon libraries (icons are Lucide, re-exported from `src/components/ui/icons.ts`).
- Don't add gradients on text, glass effects, glows or coloured shadows.
- Don't show a price you can't back with a store and a date; if it is stale, say so.
