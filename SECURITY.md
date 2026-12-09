# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private reporting instead: on the repository page, **Security › Report a vulnerability**.

Useful reports include what is affected, how to reproduce it and what an attacker gains.

## What is in scope

- The app: anything that lets a remote party read or change what is stored on the phone, run code in the in-app store web views (Coto, Jumbo, Disco, Vea) beyond loading the cart, or make the app open a link it should not.
- The promos feed and its pipeline (`services/promos`): anything that lets a third party change what the app shows.
- The allergen and gluten filters: a recipe or product shown as safe for a restriction it violates is treated as a security bug. A public issue is fine for these.

## What the app handles

Qué Como has no accounts and no backend for personal data: the profile, the plan and the cart stay on the device. The only server the project runs publishes a static promotions feed. With the in-app switch on, anonymous usage events go to Mixpanel under a random installation id; the rules for what may be sent are in `docs/ANALITICA.md`. The app never sees supermarket passwords: signing in to Coto, Jumbo, Disco or Vea happens on the store's own page inside a web view. The keys in `src/lib/stores/` are the public client keys the supermarkets' own websites ship to every browser.
