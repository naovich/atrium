#!/usr/bin/env bash
# Manual fallback when GitHub Actions cannot run (for example a billing block).
# Run by the owner from a clean checkout of main on their own machine. It does what the
# "Déployer Atrium" workflow does: build and push the image of the exact commit to GHCR,
# then run the same versioned server script over SSH as `deploy` (backup before migrations,
# digest check, smoke test, app-only rollback). Nothing is installed on the VPS.
#
# Required environment:
#   ATRIUM_SSH_HOST    VPS host name (the same value as the SSH_HOST repository secret)
#   GHCR_TOKEN         GitHub token allowed to write packages (write:packages), read from the
#                      environment only; it is sent to the server on stdin to pull the image
# Optional:
#   ATRIUM_SSH_KEY     private key for deploy@host (default: the SSH agent / ~/.ssh config)
#   GHCR_USER          GitHub login owning the token (default: naovich)
#   ATRIUM_REPO        checkout to deploy (default: the repository holding this script)
# The VPS host key must already be in ~/.ssh/known_hosts: it is never accepted automatically.
set -euo pipefail
export LC_ALL=C
umask 077

# ATRIUM_REPO lets the script run against another clean checkout of main (e.g. before it is merged).
cd -P -- "${ATRIUM_REPO:-$(dirname -- "$0")/..}"
host=${ATRIUM_SSH_HOST:?Set ATRIUM_SSH_HOST}
token=${GHCR_TOKEN:?Set GHCR_TOKEN (write:packages)}
user=${GHCR_USER:-naovich}
[[ "$host" =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || { echo 'Invalid ATRIUM_SSH_HOST.' >&2; exit 64; }
[[ "$user" =~ ^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$ ]] || { echo 'Invalid GHCR_USER.' >&2; exit 64; }
for tool in git docker ssh scp python3 jq; do command -v "$tool" >/dev/null || { echo "Missing $tool." >&2; exit 64; }; done

# Deploy only the current head of main, from a clean tree.
git fetch --quiet origin main
sha="$(git rev-parse HEAD)"
[[ "$sha" == "$(git rev-parse origin/main)" ]] || { echo 'Check out the current origin/main before deploying.' >&2; exit 64; }
[[ -z "$(git status --porcelain)" ]] || { echo 'Working tree is not clean.' >&2; exit 64; }

image=ghcr.io/naovich/atrium
metadata="$(mktemp)"
# Keep the user's Docker context and plugins; only the GHCR login is removed afterwards.
trap 'docker logout ghcr.io >/dev/null 2>&1 || true; rm -f -- "$metadata"' EXIT
printf '%s' "$token" | docker login ghcr.io --username "$user" --password-stdin >/dev/null
docker buildx build --platform linux/amd64 --push --tag "$image:$sha" \
  --label "org.opencontainers.image.source=https://github.com/naovich/atrium" \
  --label "org.opencontainers.image.revision=$sha" --metadata-file "$metadata" .
digest="$(jq -er '."containerimage.digest"' "$metadata")"
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'No image digest.' >&2; exit 65; }
echo "Image pushed: $image:$sha ($digest)"

opts=(-o BatchMode=yes -o ConnectTimeout=15 -o StrictHostKeyChecking=yes)
[[ -n "${ATRIUM_SSH_KEY:-}" ]] && opts+=(-i "$ATRIUM_SSH_KEY" -o IdentitiesOnly=yes)
destination="deploy@$host"
run="$(date -u +%s)-1"
scp "${opts[@]}" compose.production.yaml "$destination:/srv/apps/atrium/.compose-$run.incoming.yaml"
remote="$(python3 -c 'import shlex,sys; print(shlex.join(["bash","-c",open("deploy/deploy-from-github.sh").read(),"--",*sys.argv[1:]]))' "$sha" "$digest" "$run" "$user")"
printf '%s\n' "$token" | ssh -T "${opts[@]}" "$destination" "$remote"
