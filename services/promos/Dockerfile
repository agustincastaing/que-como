# Pipeline del feed de promos. Se construye en la Pi (arm64) desde el contexto
# que arma deploy.sh, que replica las rutas del repo:
#   services/promos/…, src/lib/ y src/data/ (la salud de súpers usa el código de la app),
#   scripts/lib/ (los hooks que dejan a node correr src/lib), assets/promos/logos/
# node 22.23.4, índice multi-arch; subirlo = cambiar versión y digest a propósito.
FROM node:22.23.4-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914

WORKDIR /app/services/promos
COPY services/promos/package.json services/promos/package-lock.json ./
# Sin dependencias de desarrollo (sharp y typescript son para el script de logos y el typecheck).
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# El código de la app (sin tests): los adaptadores de los súpers, resolveCart y el catálogo, para la
# salud de súpers y los estimados (src/salud/run.mjs, con node pelado). Incluye los tipos del feed.
COPY src/lib /app/src/lib
COPY src/data /app/src/data
COPY scripts/lib /app/scripts/lib
COPY assets/promos/logos /app/assets/promos/logos
COPY services/promos/tsconfig.json services/promos/logos.json ./
COPY services/promos/src ./src

ENV NODE_ENV=production \
    TZ=America/Argentina/Buenos_Aires \
    PROMOS_OUT=/data/public \
    PROMOS_STATE=/data/state \
    PROMOS_KEY_FILE=/run/secrets/anthropic-key \
    PROMOS_LOGOS=/app/assets/promos/logos \
    SALUD_OUT=/data/public \
    SALUD_STATE=/data/state \
    SALUD_WEBHOOK_FILE=/run/secrets/t3-webhook

USER node
# El servicio "salud" del compose cambia el entrypoint por node src/salud/run.mjs.
ENTRYPOINT ["node_modules/.bin/tsx", "src/run.ts"]
