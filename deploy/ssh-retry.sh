# Sourced by the deploy workflow on the GitHub runner. Never installed on the VPS.
# Retries an ssh/scp command only when the server could not be reached
# (exit code 255 with a network error). Never wrap the remote deploy script with it:
# a deploy that has started (backup, migrations) must not be replayed automatically.

ATRIUM_SSH_RETRY_DELAYS=(15 30 60 120)
ATRIUM_SSH_UNREACHABLE='Connection timed out|Operation timed out|Connection refused|No route to host|Network is unreachable|Connection reset|kex_exchange_identification|Could not resolve hostname|Temporary failure in name resolution'

# Usage: ssh_retry <label> <command> [args...]
ssh_retry() {
  local label=$1 attempt=1 max status err delay
  shift
  max=$(( ${#ATRIUM_SSH_RETRY_DELAYS[@]} + 1 ))
  err="$(mktemp)"
  while :; do
    status=0
    "$@" 2>"$err" || status=$?
    cat -- "$err" >&2
    if (( status == 0 )); then
      rm -f -- "$err"
      (( attempt == 1 )) || echo "::warning::SSH ($label) : serveur joint seulement à la tentative $attempt/$max."
      return 0
    fi
    if (( status != 255 )) || ! grep -Eq -- "$ATRIUM_SSH_UNREACHABLE" "$err"; then
      rm -f -- "$err"
      echo "SSH ($label) : échec (code $status) qui n'est pas un serveur injoignable, pas de nouvel essai." >&2
      return "$status"
    fi
    if (( attempt >= max )); then
      rm -f -- "$err"
      echo "::error::Serveur injoignable en SSH après $max essais ($label)." >&2
      return 255
    fi
    delay=${ATRIUM_SSH_RETRY_DELAYS[attempt-1]}
    attempt=$(( attempt + 1 ))
    echo "SSH ($label) : serveur injoignable, tentative $attempt/$max dans $delay s…"
    sleep "$delay"
  done
}
