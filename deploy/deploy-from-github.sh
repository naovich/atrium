#!/usr/bin/env bash
# Executed over authenticated SSH by GitHub Actions. Never installed on the VPS.
set -euo pipefail
export LC_ALL=C
umask 077

[[ "$#" == 4 && "$(id -un)" == deploy && "$EUID" != 0 ]] || exit 64
sha=$1 digest=$2 run=$3 actor=$4
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$digest" =~ ^sha256:[0-9a-f]{64}$ && "$run" =~ ^[0-9]+-[0-9]+$ ]] || exit 64
[[ "$actor" =~ ^[A-Za-z0-9][A-Za-z0-9_-]{0,99}(\[bot\])?$ ]] || exit 64
IFS= read -r registry_token || exit 64
[[ "${#registry_token}" -ge 20 && "${#registry_token}" -le 512 && "$registry_token" =~ ^[[:graph:]]+$ ]] || exit 64
exec 0</dev/null
cd -P -- /srv/apps/atrium
[[ "$PWD" == /srv/apps/atrium && -O . && -w . ]] || exit 64

candidate=".compose-$run.incoming.yaml"
compose_file=compose.production.yaml
[[ -f "$candidate" && ! -L "$candidate" && -O "$candidate" ]] || exit 64
[[ -f "$compose_file" && ! -L "$compose_file" && -O "$compose_file" ]] || exit 64
if [[ -f .env.production && ! -L .env.production ]]; then
  env_file=.env.production
elif [[ -f .env && ! -L .env ]]; then
  env_file=.env
else
  echo 'Missing deploy-owned production environment file.' >&2; exit 64
fi
[[ "$(stat -c '%a:%u' -- "$env_file")" == "600:$EUID" ]] || exit 64
[[ -f secrets/owner.sha256 && ! -L secrets/owner.sha256 && -d state && ! -L state ]] || exit 64
[[ "$(stat -c '%u' -- state)" == 1000 ]] || exit 64

exec 9>.deploy.lock
flock -n 9
docker_config="$(mktemp -d)"
export DOCKER_CONFIG="$docker_config"
backup_tmp=''
release_tmp=''
old_compose=''
cleanup() {
  rm -rf -- "$docker_config"
  rm -f -- "$candidate"
  [[ -z "$backup_tmp" ]] || rm -f -- "$backup_tmp"
  [[ -z "$release_tmp" ]] || rm -f -- "$release_tmp"
  [[ -z "$old_compose" ]] || rm -f -- "$old_compose"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
ref=ghcr.io/naovich/atrium
export ATRIUM_IMAGE="$ref:$sha"
compose(){ docker compose --project-directory /srv/apps/atrium --project-name atrium-production --env-file "$env_file" -f "$1" "${@:2}"; }
compose "$candidate" config --quiet
compose "$compose_file" config --quiet

# Permit recovery of a stopped app, but never bootstrap an empty/new database.
volume=atrium-production_pgdata
[[ "$(docker volume inspect "$volume" --format '{{index .Labels "com.docker.compose.project"}}/{{index .Labels "com.docker.compose.volume"}}')" == atrium-production/pgdata ]] ||
  { echo 'Existing migrated PostgreSQL volume required.' >&2; exit 65; }
db_container="$(compose "$compose_file" ps --all -q db)"
app_container="$(compose "$compose_file" ps --status running -q app)"
previous=''
if [[ -n "$app_container" ]]; then
  [[ "$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/atrium"}}{{.Source}}{{end}}{{end}}' "$app_container")" == /srv/apps/atrium/state ]] ||
    { echo 'Existing app still uses another state directory; no deployment attempted.' >&2; exit 65; }
  previous="$(docker inspect --format '{{.Config.Image}}' "$app_container")"
  [[ "$previous" =~ ^ghcr\.io/naovich/atrium(:[0-9a-f]{40}|@sha256:[0-9a-f]{64})$ ]] || { echo 'Cannot identify a known previous image.' >&2; exit 65; }
  docker image inspect "$previous" >/dev/null
fi

db_image="$(compose "$candidate" config --images db)"
[[ "$db_image" =~ ^postgres:17\.[0-9]+-alpine[0-9]+\.[0-9]+$ ]] || { echo 'Expected a pinned PostgreSQL 17 image.' >&2; exit 65; }
compose "$candidate" pull db
# Read PG_VERSION and the control file from a read-only mount before any start.
docker run --rm --network none --read-only --mount "type=volume,source=$volume,target=/existing,readonly" \
  --entrypoint sh "$db_image" -ec '[ "$(cat /existing/PG_VERSION)" = 17 ] && test -s /existing/global/pg_control' ||
  { echo 'Mounted volume is not an initialized PostgreSQL 17 cluster.' >&2; exit 65; }

verify_mounted_volume() {
  [[ "$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' "$1")" == "$volume" ]]
}
if [[ -n "$db_container" ]]; then
  verify_mounted_volume "$db_container" || { echo 'Existing PostgreSQL container uses another volume.' >&2; exit 65; }
  if [[ "$(docker inspect --format '{{.State.Running}}' "$db_container")" != true ]]; then
    docker start "$db_container" >/dev/null
  fi
else
  compose "$candidate" up -d --no-deps --no-build --pull never --wait --wait-timeout 120 db
  db_container="$(compose "$candidate" ps --status running -q db)"
  [[ -n "$db_container" ]] && verify_mounted_volume "$db_container" || exit 65
fi
ready=0
for ((i=0;i<30;i++)); do
  if docker exec "$db_container" pg_isready -q -U atrium -d atrium; then ready=1; break; fi
  sleep 2
done
[[ "$ready" == 1 ]] || { echo 'PostgreSQL was not ready for a backup.' >&2; exit 65; }

# Keep backups away from web paths; do not print their contents or copy them back to CI.
backup_dir="$HOME/backups/atrium"
install -d -m 700 -- "$backup_dir"
[[ ! -L "$backup_dir" && "$(stat -c '%a:%u' -- "$backup_dir")" == "700:$EUID" ]] || exit 64
stamp="$(date -u +%Y%m%dT%H%M%SZ)-$run"
backup_tmp="$(mktemp "$backup_dir/.atrium-$stamp.XXXXXX")"
docker exec "$db_container" pg_dump -Fc -U atrium -d atrium > "$backup_tmp"
[[ -s "$backup_tmp" ]]
docker exec -i "$db_container" pg_restore --list < "$backup_tmp" >/dev/null
backup="$backup_dir/atrium-$stamp.dump"
mv -- "$backup_tmp" "$backup"
backup_tmp=''
echo "PostgreSQL backup validated: atrium-$stamp.dump"

printf '%s' "$registry_token" | docker login ghcr.io --username "$actor" --password-stdin >/dev/null
unset registry_token
compose "$candidate" pull app db
docker image inspect "$ATRIUM_IMAGE" --format '{{range .RepoDigests}}{{println .}}{{end}}' | grep -Fxq "$ref@$digest"
old_compose="$(mktemp .compose-previous.XXXXXX.yaml)"
cp -- "$compose_file" "$old_compose"

public_smoke(){
  local base=https://atrium.omicroncreative.com code
  curl --retry 4 --retry-all-errors --max-time 10 --fail --silent --show-error "$base/api/health" |
    grep -Eq '^\{"status":"ok"\}$' || return 1
  code="$(curl --max-time 10 --silent --show-error -o /dev/null -w '%{http_code}' "$base/api/projects")" || return 1
  [[ "$code" == 401 ]]
}
if ! compose "$candidate" up -d --no-build --pull never --remove-orphans --wait --wait-timeout 160 || ! public_smoke; then
  echo 'Deployment failed. The database is never restored automatically.' >&2
  if [[ -z "$previous" ]]; then
    echo 'No app was running before recovery. The verified database backup was retained.' >&2
    exit 1
  fi
  if ATRIUM_IMAGE="$previous" compose "$old_compose" up -d --no-deps --no-build --pull never --wait --wait-timeout 120 app && public_smoke; then
    echo 'Previous app is responding. The deploy remains failed; review migrations before retrying.' >&2
  else
    echo 'Rollback not healthy. Ask the database administrator to assess the retained backup.' >&2
  fi
  exit 1
fi

release_tmp="$(mktemp .atrium-release.XXXXXX)"
printf 'ATRIUM_IMAGE=%s\nATRIUM_IMAGE_DIGEST=%s\n' "$ATRIUM_IMAGE" "$digest" > "$release_tmp"
mv -- "$candidate" "$compose_file"
mv -- "$release_tmp" .atrium-release.env
release_tmp=''
# Keep the latest five successful/attempted verified backups; retain all on failure.
shopt -s nullglob
backups=("$backup_dir"/atrium-????????T??????Z-*.dump)
for ((i=0;i<${#backups[@]}-5;i++)); do
  [[ -f "${backups[i]}" && ! -L "${backups[i]}" ]] || continue
  rm -- "${backups[i]}"
done
echo "Atrium deployed: $ATRIUM_IMAGE"
