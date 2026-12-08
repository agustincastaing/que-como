// Dónde se publica el feed. Un solo lugar para el pipeline y sus scripts; la app
// tiene su propia copia en src/lib/promos/feed.ts (FEED_URL). Otro despliegue lo
// cambia con PROMOS_FEED_URL.

const DEFAULT_FEED_URL = "https://keepet-pi.taile52de6.ts.net:10000/promos/v1.json";

export const FEED_URL = process.env.PROMOS_FEED_URL?.trim() || DEFAULT_FEED_URL;
