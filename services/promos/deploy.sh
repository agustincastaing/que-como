#!/usr/bin/env bash
# Despliega el pipeline de promos en la Raspberry Pi (ssh pi) desde este repo.
#
#   services/promos/deploy.sh            sincroniza, construye la imagen y deja el timer andando
#   services/promos/deploy.sh --run      además corre una vez ahora (y muestra el log)
#   services/promos/deploy.sh --test-webhook   además manda {"day":"test","test":true} al webhook de alertas
#
# Toca solo ~/apps/que-como-datos y las unidades que-como-{promos,salud,estimados}.{service,timer}.
# No toca otros contenedores ni `tailscale serve`.
set -euo pipefail

HOST="${PROMOS_HOST:-pi}"
REMOTE="apps/que-como-datos"
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cd "$ROOT"

echo "→ $HOST:~/$REMOTE"
ssh "$HOST" "mkdir -p ~/$REMOTE/{pipeline,deploy,public,state,secrets} && chmod 700 ~/$REMOTE/secrets"

# Contexto de build: las mismas rutas que en el repo, para que los imports relativos funcionen.
rsync -a --delete --relative \
  services/promos/package.json services/promos/package-lock.json services/promos/tsconfig.json \
  services/promos/logos.json services/promos/Dockerfile services/promos/src \
  src/lib src/data scripts/lib assets/promos/logos \
  --exclude __tests__ --exclude __fixtures__ --exclude PRICES.md \
  "$HOST:$REMOTE/pipeline/"

# Compose, config de nginx y unidades de systemd, todo bajo ~/apps/que-como-datos/deploy.
# Guarda una copia del compose anterior la primera vez.
ssh "$HOST" "cd ~/$REMOTE/deploy && [ -f docker-compose.yml.orig ] || cp docker-compose.yml docker-compose.yml.orig 2>/dev/null || true"
rsync -a services/promos/deploy/docker-compose.yml \
  services/promos/deploy/que-como-promos.service services/promos/deploy/que-como-promos.timer \
  services/promos/deploy/que-como-salud.service services/promos/deploy/que-como-salud.timer \
  services/promos/deploy/que-como-estimados.service services/promos/deploy/que-como-estimados.timer \
  "$HOST:$REMOTE/deploy/"
# nginx.conf se montaba como archivo suelto: rsync lo reemplaza con un inodo nuevo y el contenedor
# seguía viendo el viejo. Ahora se monta el directorio nginx/ (y se recarga nginx más abajo).
rsync -a --delete services/promos/deploy/nginx/ "$HOST:$REMOTE/deploy/nginx/"
ssh "$HOST" "rm -f ~/$REMOTE/deploy/nginx.conf"

# Timer de systemd: se instala desde el directorio de deploy (del usuario, no /tmp, que es de todos).
ssh "$HOST" "cd ~/$REMOTE/deploy \
  && sudo install -m 644 -o root -g root que-como-promos.service que-como-promos.timer \
       que-como-salud.service que-como-salud.timer que-como-estimados.service que-como-estimados.timer /etc/systemd/system/ \
  && sudo systemctl daemon-reload \
  && sudo systemctl enable --now que-como-promos.timer que-como-salud.timer que-como-estimados.timer"

# Imagen nueva y nginx al día. Borra solo la imagen anterior del pipeline, por id: nada de prune.
# Las bases (node, nginx) están fijadas por digest en el Dockerfile y el compose, así que no hace
# falta --pull: una versión nueva se adopta cambiando esos digests en un PR.
# nginx: se valida la config en un contenedor descartable con la misma imagen y los mismos mounts
# (si falla, el script corta antes de tocar el que está andando); `up -d web` lo recrea solo si
# cambió el compose o la imagen, y si no lo recrea se le hace `nginx -s reload` (sin cortes).
ssh "$HOST" "cd ~/$REMOTE/deploy \
  && old=\$(docker image inspect -f '{{.Id}}' que-como-promos:latest 2>/dev/null || true) \
  && docker compose build pipeline \
  && new=\$(docker image inspect -f '{{.Id}}' que-como-promos:latest) \
  && { [ -z \"\$old\" ] || [ \"\$old\" = \"\$new\" ] || docker image rm \"\$old\" >/dev/null || true; } \
  && docker compose run --rm --no-deps -T --entrypoint nginx web -t \
  && before=\$(docker inspect -f '{{.Id}}' que-como-datos-web 2>/dev/null || true) \
  && docker compose up -d web \
  && after=\$(docker inspect -f '{{.Id}}' que-como-datos-web) \
  && { [ \"\$before\" != \"\$after\" ] || docker exec que-como-datos-web nginx -s reload; }"

ssh "$HOST" "systemctl list-timers 'que-como-*' --no-pager | head -5"

if [[ "${1:-}" == "--run" ]]; then
  echo "→ corrida manual"
  ssh "$HOST" "sudo systemctl start que-como-promos.service; journalctl -u que-como-promos.service -n 40 --no-pager -o cat"
fi
if [[ "${1:-}" == "--test-webhook" ]]; then
  echo "→ webhook de prueba"
  ssh "$HOST" "cd ~/$REMOTE/deploy && docker compose run --rm --no-TTY salud --test-webhook"
fi
echo "listo: https://keepet-pi.taile52de6.ts.net:10000/promos/v1.json"
