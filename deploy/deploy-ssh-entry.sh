#!/bin/sh
# Install root-owned as /usr/local/sbin/atrium-deploy-ssh.
[ "${SSH_ORIGINAL_COMMAND:-}" = deploy-atrium ] || exit 64
exec /usr/bin/sudo -n /usr/local/sbin/atrium-deploy
