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
[[ ! -L /opt/atrium-managed && "$(stat -c '%a:%u' /opt/atrium-managed)" == 700:0 ]] || exit 64
cd /opt/atrium-managed
[[ -f .env.production && ! -L .env.production && "$(stat -c '%a:%u' .env.production)" == 600:0 ]] || exit 64
[[ -f compose.production.yaml && ! -L compose.production.yaml && "$(stat -c '%a:%u' compose.production.yaml)" == 600:0 ]] || exit 64
exec 9>.deploy.lock
flock -n 9
docker_config="$(mktemp -d)"
export DOCKER_CONFIG="$docker_config"
backup=
candidate=
cleanup() {
  rm -rf -- "$docker_config"
  if [[ -n "$backup" ]]; then rm -f -- "$backup"; fi
  if [[ -n "$candidate" ]]; then rm -f -- "$candidate"; fi
}
trap cleanup EXIT
printf '%s' "$registry_token" | docker login ghcr.io --username "$registry_user" --password-stdin >/dev/null
unset registry_token
export ATRIUM_IMAGE="ghcr.io/naovich/atrium@$digest"
compose() { docker compose --env-file .env.production -f compose.production.yaml "$@"; }
proxy_dir=/root/docker/nginx/conf.d
nginx_config=atrium.nginx.conf
[[ -f "$nginx_config" && ! -L "$nginx_config" && "$(stat -c '%a:%u' "$nginx_config")" == 600:0 ]] || exit 64
target="$proxy_dir/atrium.conf"
[[ -f "$target" && ! -L "$target" ]] || exit 64
compose config --quiet
compose pull app
compose up -d --no-build --wait --wait-timeout 160
compose exec -T app node -e "Promise.all([fetch('http://127.0.0.1:3000/api/health'),fetch('http://127.0.0.1:3000/api/projects')]).then(([a,b])=>{if(a.status!==200||b.status!==401)process.exitCode=1;}).catch(()=>process.exitCode=1);"
if ! cmp -s "$nginx_config" "$target"; then
  backup="$(mktemp "$proxy_dir/.atrium-old.XXXXXX")"
  candidate="$(mktemp "$proxy_dir/.atrium-new.XXXXXX")"
  cp -p -- "$target" "$backup"
  install -m 644 -- "$nginx_config" "$candidate"
  mv -fT -- "$candidate" "$target"
  if ! docker exec nginx nginx -t || ! docker exec nginx nginx -s reload; then
    mv -fT -- "$backup" "$target"
    docker exec nginx nginx -s reload || true
    exit 1
  fi
  mv -fT -- "$backup" atrium.nginx.previous
  backup=
  candidate=
fi
printf '%s\n' "$ATRIUM_IMAGE" > .last-deployed
