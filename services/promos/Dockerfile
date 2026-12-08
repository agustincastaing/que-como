# Pipeline del feed de promos. Se construye en la Pi (arm64) desde el contexto
# que arma deploy.sh, que replica las rutas del repo:
#   services/promos/…, src/lib/promos/types.ts, src/lib/types.ts, assets/promos/logos/
# node 22.23.4, índice multi-arch; subirlo = cambiar versión y digest a propósito.
FROM node:22.23.4-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914

WORKDIR /app/services/promos
COPY services/promos/package.json services/promos/package-lock.json ./
# Sin dependencias de desarrollo (sharp y typescript son para el script de logos y el typecheck).
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY src/lib/promos/types.ts /app/src/lib/promos/types.ts
COPY src/lib/types.ts /app/src/lib/types.ts
COPY assets/promos/logos /app/assets/promos/logos
COPY services/promos/tsconfig.json services/promos/logos.json ./
COPY services/promos/src ./src

ENV NODE_ENV=production \
    TZ=America/Argentina/Buenos_Aires \
    PROMOS_OUT=/data/public \
    PROMOS_STATE=/data/state \
    PROMOS_KEY_FILE=/run/secrets/anthropic-key \
    PROMOS_LOGOS=/app/assets/promos/logos

USER node
ENTRYPOINT ["node_modules/.bin/tsx", "src/run.ts"]
