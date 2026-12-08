#!/usr/bin/env bash
# Install root-owned as /usr/local/sbin/atrium-deploy, called via narrowly scoped sudo.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
export LC_ALL=C
umask 077

[[ "$EUID" == 0 && "${SUDO_USER:-}" == atrium-deploy && "$#" == 0 ]] || exit 64
IFS= read -r digest || exit 64
IFS= read -r registry_user || exit 64
IFS= read -r registry_token || exit 64
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || exit 64
[[ "$registry_user" =~ ^[A-Za-z0-9][A-Za-z0-9_-]{0,99}(\[bot\])?$ ]] || exit 64
[[ "$registry_token" =~ ^[[:graph:]]{20,512}$ ]] || exit 64
exec 0</dev/null
[[ ! -L /srv/apps/atrium && "$(stat -c '%a:%u' /srv/apps/atrium)" == 700:0 ]] || exit 64
cd /srv/apps/atrium
[[ -f .env.production && ! -L .env.production && "$(stat -c '%a:%u' .env.production)" == 600:0 ]] || exit 64
[[ -f compose.production.yaml && ! -L compose.production.yaml && "$(stat -c '%a:%u' compose.production.yaml)" == 600:0 ]] || exit 64
exec 9>.deploy.lock
flock -n 9
docker_config="$(mktemp -d)"
export DOCKER_CONFIG="$docker_config"
trap 'rm -rf "$docker_config"' EXIT
printf '%s' "$registry_token" | docker login ghcr.io --username "$registry_user" --password-stdin >/dev/null
unset registry_token
export ATRIUM_IMAGE="ghcr.io/naovich/atrium@$digest"
compose() { docker compose --env-file .env.production -f compose.production.yaml "$@"; }
compose config --quiet
compose pull app
compose up -d --no-build --wait --wait-timeout 160
compose exec -T app node -e "Promise.all([fetch('http://127.0.0.1:3000/api/health'),fetch('http://127.0.0.1:3000/api/projects')]).then(([a,b])=>{if(a.status!==200||b.status!==401)process.exitCode=1;}).catch(()=>process.exitCode=1);"
printf '%s\n' "$ATRIUM_IMAGE" > .last-deployed
