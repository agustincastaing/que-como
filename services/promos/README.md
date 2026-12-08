# Pipeline de promos bancarias

> **In English:** this is the pipeline that builds the bank and wallet promotions feed the app reads. It fetches each chain's and wallet's public promotions page (honouring `robots.txt`), validates every figure against the source text and publishes one static JSON. It is a small Node project (npm, Node 22+) that runs on a timer. The rest of this README, like the code in this folder, is in Spanish. The design is in [`docs/PROMOS.md`](../../docs/PROMOS.md) and the sources in [`docs/DATA-SOURCES.md`](../../docs/DATA-SOURCES.md).

Arma el feed público de promos que lee la app (`src/lib/promos/types.ts` es el contrato) y lo publica en la Raspberry Pi:

- Feed: <https://keepet-pi.taile52de6.ts.net:10000/promos/v1.json>
- Logos: `https://keepet-pi.taile52de6.ts.net:10000/logos/<id>.png` (128 px) y `<id>@2x.png` (256 px)
- Salud de la última corrida (`promos/status.json`) y feeds anteriores (`promos/archive/YYYY-MM-DDTHH.json`, hora de Argentina, los últimos 30): **no se sirven por la web** (nginx responde 404); se leen por ssh, ver «Logs y salud».

Diseño y razones: [`docs/PROMOS.md`](../../docs/PROMOS.md).

## Qué hace una corrida

```
fetch     un adaptador por fuente (src/adapters/), respetando robots.txt
parse     campos estructurados → borradores (src/lib/draft.ts)
enrich    reglas fijas sobre el texto: tope, mínimo, liquidación, exclusiones, acumulación
extract   Claude Haiku 5.5 sobre los legales nuevos (si está la clave; caché por hash en state/)
validate  reglas duras: cada número literal en la fuente, fechas sanas, días coherentes, canal conocido
merge     la misma promo en la cadena y en la billetera/banco → una, con confianza
publish   salud por fuente (o lo último bueno), v1.json atómico, archivo, status.json, diff
```

| Fuente | Qué da | Notas |
|---|---|---|
| `coto` | Lista de descuentos digitales (online) y de sucursal, tope en texto | Sin fechas: si el legal es del mes en curso se usa, si no se asume el mes. |
| `carrefour` | Master Data BP/FB/FC: %, días, formato/canal, fechas, legal | `active=true` trae historia: se filtra por fecha. |
| `dia` | JSON dentro del HTML de medios de pago | % y vigencia solo en el texto; sin vigencia legible, no se publica. |
| `cencosud` | Un documento con las promos de Jumbo, Disco y Vea | Las promos del mes pueden tardar unos días en aparecer. |
| `changomas` | Igual que Carrefour (gdn-services) | `market` = solo sucursal (MasGO), `express` = presencial y online; el legal manda si es explícito. |
| `modo` | Página de cada promo de súper del mes (`modo.com.ar/promos/<súper>-<mes><aa>`) | Días, canal (`payment_flow`), tope y mínimo estructurados, bancos adheridos del legal. robots.txt solo bloquea `/api/`. |
| `cuentadni` | Beneficios del rubro supermercados + legal | Confirma o suma promos de Cuenta DNI. |
| `bbva` | Catálogo de beneficios, tag supermercados | Solo confirma (% y tope de MODO); no publica promos propias. |

No se usan: la API de Semana Nación de BNA (robots.txt la bloquea), Galicia (WAF, y en noviembre no tiene % propio en las cadenas), Banco Ciudad (sus promos de súper ya vienen en la fuente de Coto), Mercado Pago, Macro y Santander (sin acceso). No se contacta a bancos ni a MODO.

### Cuándo publica y cómo falla

Publica solo, sin revisión humana (`docs/PROMOS.md` §4). Lo que lo hace seguro:

- **Nada sin evidencia.** Cada %, tope y mínimo tiene que estar escrito literal en el texto de la fuente; lo que el modelo devuelva además tiene que venir con la frase exacta del legal. Si no, la promo se publica con confianza `baja` (la app no la suma) y el motivo queda en `status.json → lowConfidence`. Nunca se borra en silencio.
- **Topes sin período** ("Tope $15.000"): se asume lo más conservador (`vigencia`, por persona) y la condición lo dice.
- **Canal desconocido:** sale como `sucursal` con confianza `baja`, así la app (que filtra `online`) no la recomienda.
- **Por fuente:** si una fuente da error, 0 promos o cambia más del 50 % contra la última corrida buena, se publican sus promos anteriores y queda `sources[].ok = false`. Un salto grande que se repite (±20 %) en la corrida siguiente se acepta como la nueva normalidad (cambio de mes). Dos fallas seguidas → `ALERT` en el log y en `status.json → alerts`.
- **Vencidas** (`validTo` < hoy, hora argentina): no se publican.
- **Corrida entera:** si algo revienta o el feed no cumple el contrato (`src/feed-check.ts`), no se escribe `v1.json` (queda el anterior), `status.json` dice `ok: false` y el servicio termina con error. La app deja de mostrar cifras cuando pasa `staleAfter` (generado + 72 h).

Confianza: `alta` = cadena + billetera/banco coinciden en día y %, tope conocido y fechas de la fuente; `media` = una fuente estructurada sin contradicciones; `baja` = falló una regla dura, legal de otro período sin tope, o canal desconocido.

## Correr local

```bash
cd services/promos
npm ci
npm run dry                                   # todas las fuentes en vivo → .local/public, .local/state
npx tsx src/run.ts --out .local/public --state .local/state --only coto,modo --no-extract
npx tsx src/run.ts --out .local/public --state .local/state --fixtures test/fixtures   # sin red
npm run report -- .local/public/promos/v1.json --list    # tabla de cobertura y cada promo
npm run check-feed                            # valida el feed público contra el contrato
npm run typecheck
```

Los tests corren con el jest de la raíz: `pnpm test` (o `npx jest services/promos`). Para regrabar los fixtures: `npx tsx src/run.ts --out .local/public --state .local/state --record .local/raw --no-extract && npm run record-fixtures`.

Con `ANTHROPIC_API_KEY` en el entorno, la corrida local usa la extracción.

## Deploy (Raspberry Pi)

```bash
services/promos/deploy.sh          # sincroniza, construye la imagen arm64 en la Pi, instala el timer
services/promos/deploy.sh --run    # además corre una vez y muestra el log
```

En la Pi (`ssh pi`), todo vive en `~/apps/que-como-datos/`:

```
deploy/      docker-compose.yml (web = nginx con imagen fijada por digest, pipeline = perfil "jobs"), nginx/default.conf (se monta el directorio, no el archivo)
pipeline/    contexto de build (las rutas del repo que necesita la imagen)
public/      lo que sirve nginx: promos/ y logos/
state/       last-good/<fuente>.json, health.json, extract-cache/, runs.log
secrets/     anthropic-key (modo 600)
```

Horarios (`que-como-promos.timer`, hora argentina): 9:00 y 21:00 todos los días, y cada 3 h del 1 al 3 de cada mes. `Persistent=true`: si la Pi estaba apagada, corre al prender.

## Logs y salud

```bash
ssh pi 'systemctl list-timers que-como-promos.timer'                     # próxima corrida
ssh pi 'journalctl -u que-como-promos -n 60 -o cat'                      # la última corrida
ssh pi 'journalctl -u que-como-promos -g ALERT --since -7d -o short-iso' # alertas de la semana
ssh pi 'tail -5 ~/apps/que-como-datos/state/runs.log'                    # una línea por corrida
ssh pi 'cat ~/apps/que-como-datos/public/promos/status.json' | jq '{ok, generatedAt, alerts, diff, sources: [.sources[] | {id, ok, count, error}]}'
```

## Web (nginx) e imágenes

- `deploy.sh` valida la config con `nginx -t` en un contenedor descartable y, si el compose no recreó el contenedor, le hace `nginx -s reload`: un cambio en `deploy/nginx/default.conf` se aplica solo, sin cortes.
- Solo se sirven `promos/v1.json` y `logos/`. `status.json` y `archive/` dan 404 a propósito. Todas las respuestas llevan `X-Content-Type-Options: nosniff` (ojo: un `add_header` dentro de un `location` reemplaza a los del `server`, hay que repetirlos).
- `nginx` y `node` están fijados por versión y digest (índice multi-arch) en `deploy/docker-compose.yml` y `Dockerfile`; por eso el build ya no usa `--pull`. Para subir de versión: `docker buildx imagetools inspect nginx:<versión>-alpine` (o `node:<versión>-alpine`), cambiar versión y digest en un PR y desplegar.

## La clave de Anthropic

Sin clave el pipeline corre igual (campos estructurados y reglas fijas; los topes que no se entienden quedan como "sin dato"). Con clave, extrae los legales nuevos con `claude-haiku-5-5` y guarda el resultado por hash del texto: una re-corrida sin cambios no gasta nada.

```bash
# poner o rotar (se toma en la corrida siguiente, sin reiniciar nada)
ssh pi 'umask 077; cat > ~/apps/que-como-datos/secrets/anthropic-key' < archivo-con-la-clave
# sacarla
ssh pi 'rm ~/apps/que-como-datos/secrets/anthropic-key'
```

Costo: Haiku 5.5 sale US$0,10 / US$0,50 por millón de tokens de entrada/salida. Un legal es ~3k tokens de entrada y ~1k de salida: menos de US$0,001 por texto. A principio de mes cambian ~150–250 legales; el resto del mes, unos pocos por día. Del orden de US$0,25 por mes; `status.json → extraction.costUsd` dice lo de cada corrida.

## Volver a un feed anterior

```bash
ssh pi
cd ~/apps/que-como-datos
sudo systemctl stop que-como-promos.timer                 # que no lo pise la próxima corrida
ls public/promos/archive/                                 # elegir uno (solo se ven por ssh)
cp public/promos/archive/2026-11-01T09.json public/promos/v1.json.tmp && mv public/promos/v1.json.tmp public/promos/v1.json
# cuando el problema esté arreglado:
sudo systemctl start que-como-promos.timer
```

Ojo: el feed archivado conserva su `staleAfter`; si tiene más de 72 h, la app lo trata como viejo (no muestra cifras), que es lo correcto.

## Logos

`npm run logos` baja los logos oficiales (ícono del sitio del emisor o la cadena; si no hay uno usable, el logo que la cadena muestra en su propia página de promos), los normaliza a PNG cuadrado sobre blanco y escribe `assets/promos/logos/`, `logos.json` (color de marca y origen) y `src/lib/promos/logos.ts` (copia para usar sin conexión). Deja una hoja de contactos en `.local/logos-contact.png` para revisarlos a ojo. Después: commit y `deploy.sh`.

Sin logo hoy: Coto y Tarjeta Coto (el CDN de imágenes de Coto bloquea todo en robots.txt), Día (su logo oficial es blanco, para fondo rojo) y Banco de Corrientes. La app usa el chip con iniciales.

## Snapshot para la app

`npm run snapshot` copia el feed publicado a `src/data/promos-snapshot.json` (viaja en cada OTA como piso sin conexión). Correrlo antes de mergear a `staging` un release que toque promos.
