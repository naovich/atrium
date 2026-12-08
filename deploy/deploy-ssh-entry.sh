#!/bin/sh
# Install root-owned as /usr/local/sbin/atrium-deploy-ssh.
set -eu
[ "$#" -eq 0 ] || exit 64
case "$(/usr/bin/id -un):${SSH_ORIGINAL_COMMAND:-}" in
  deploy:|atrium-deploy:/usr/local/sbin/atrium-deploy-ssh) ;;
  *) exit 64 ;;
esac
exec /usr/bin/sudo -n /usr/local/sbin/atrium-deploy
