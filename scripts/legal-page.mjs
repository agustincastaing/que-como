#!/usr/bin/env node
// Writes the public pages App Store Connect asks for from the same text the app shows (src/lib/legal.ts):
//   site/privacidad.html  → Privacy Policy URL
//   site/index.html       → Support URL (and Marketing URL)
// Static files, no build: host the site/ folder anywhere (GitHub Pages, Cloudflare Pages, Netlify).
//   node scripts/legal-page.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { importApp } from "./lib/app.mjs";

const { PRIVACY, LEGAL_UPDATED, SUPPORT_EMAIL, NOT_AFFILIATED } = await importApp("src/lib/legal.ts");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mail = SUPPORT_EMAIL ? `<a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>` : null;
if (!mail) console.warn("⚠️  SUPPORT_EMAIL está vacío en src/lib/legal.ts: las páginas salen sin contacto. No las publiques así.");

const page = (title, body) => `<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Qué Como</title>
<style>
  :root { color-scheme: light dark; --ink: #1b1c1f; --muted: #5d5f66; --ground: #ffffff; --accent: #c2511d; }
  @media (prefers-color-scheme: dark) { :root { --ink: #f3f1ec; --muted: #a9aab0; --ground: #101114; --accent: #f08a55; } }
  body { margin: 0; background: var(--ground); color: var(--ink); font: 17px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 640px; margin: 0 auto; padding: 48px 20px 80px; }
  .brand { font-weight: 800; letter-spacing: -0.01em; color: var(--ink); text-decoration: none; }
  h1 { font-size: 34px; line-height: 1.15; letter-spacing: -0.02em; margin: 28px 0 4px; }
  h2 { font-size: 20px; margin: 36px 0 0; }
  p { color: var(--muted); margin: 10px 0 0; }
  .meta { font-size: 14px; }
  a { color: var(--accent); }
  nav { margin-top: 48px; font-size: 15px; }
</style>
</head>
<body>
<main>
<a class="brand" href="./">Qué Como</a>
${body}
</main>
</body>
</html>
`;

const privacy = page(
  "Privacidad",
  `<h1>Privacidad</h1>
<p class="meta">Actualizada el ${esc(LEGAL_UPDATED)}</p>
${PRIVACY.map((s) => `<h2>${esc(s.title)}</h2>\n${s.body.map((p) => `<p>${esc(p)}</p>`).join("\n")}`).join("\n")}
${mail ? `<p>¿Dudas? Escribinos a ${mail}.</p>` : ""}
<nav><a href="./">Ayuda y contacto</a></nav>`,
);

const support = page(
  "Ayuda",
  `<h1>La semana resuelta.</h1>
<p>Qué Como arma tu semana de comidas con tu presupuesto y lo que no pueden comer en casa, y te deja la lista de compras con precios de tu súper. Para iPhone, en español de Argentina.</p>
<h2>Ayuda y contacto</h2>
${mail ? `<p>¿Algo no anda o tenés una idea? Escribinos a ${mail} y te contestamos.</p>` : ""}
<p>Si un precio o un producto no coincide con lo que ves en el súper, contanos cuál y en qué súper: los precios salen de sus páginas en el momento y pueden cambiar.</p>
<h2>Tus datos</h2>
<p>No hay cuentas: tus respuestas y tu semana quedan en tu teléfono. Solo salen datos de uso anónimos, que podés apagar en Vos. Lo borrás desde Vos › Borrar mis datos. <a href="./privacidad.html">Leé la política de privacidad</a>.</p>
<h2>Importante</h2>
<p>La información sobre alérgenos y sin TACC es orientativa: revisá siempre la etiqueta.</p>
<p>${esc(NOT_AFFILIATED)}</p>`,
);

mkdirSync(new URL("../site/", import.meta.url), { recursive: true });
writeFileSync(new URL("../site/privacidad.html", import.meta.url), privacy);
writeFileSync(new URL("../site/index.html", import.meta.url), support);
console.log("site/privacidad.html y site/index.html escritos.");
