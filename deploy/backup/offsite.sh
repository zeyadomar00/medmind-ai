#!/bin/sh
# MedMind AI — copy ONE customer's backups volume OFF the server, encrypted, with restic.
# Runs on that customer's HOST (cron, after the 02:00 backup), not in a container:
#   30 3 * * *  /srv/medmind/deploy/backup/offsite.sh >> /var/log/medmind-offsite.log 2>&1
#
# Dedicated deployments (docs 24): every customer has its OWN restic repository, its OWN password and
# a bucket key limited to its own bucket/prefix. This script refuses to run if the repository path
# does not end with this customer's slug, so two customers can never share a repository by mistake.
#
# Needs (on the host, root-only file /etc/medmind/offsite.env, chmod 600):
#   MEDMIND_CUSTOMER=nile-dental                                        # same slug as production.env
#   RESTIC_REPOSITORY=s3:https://<s3-compatible-endpoint>/<bucket>/nile-dental
#   RESTIC_PASSWORD_FILE=/etc/medmind/restic-password                   # keep a copy OFF the server
#   AWS_ACCESS_KEY_ID=...  AWS_SECRET_ACCESS_KEY=...                     # key limited to this customer's prefix
#   COMPOSE_PROJECT_NAME=medmind-nile-dental                            # optional (default medmind-<slug>)
# restic encrypts client-side (AES-256), so the storage provider never sees readable data.
# NOT VERIFIED against a real bucket yet (docs 18 §4): needs the bucket and restic on the host.
set -eu
CONF="${OFFSITE_ENV:-/etc/medmind/offsite.env}"
[ -r "$CONF" ] || { echo "offsite: missing $CONF" >&2; exit 1; }
. "$CONF"

: "${MEDMIND_CUSTOMER:?offsite: MEDMIND_CUSTOMER missing in $CONF}"
: "${RESTIC_REPOSITORY:?offsite: RESTIC_REPOSITORY missing}" "${RESTIC_PASSWORD_FILE:?offsite: RESTIC_PASSWORD_FILE missing}"
case "$MEDMIND_CUSTOMER" in
  *[!a-z0-9-]*|-*|*-|"") echo "offsite: MEDMIND_CUSTOMER must be a slug (a-z, 0-9, -)" >&2; exit 1 ;;
esac
case "${RESTIC_REPOSITORY%/}" in
  */"$MEDMIND_CUSTOMER") ;;
  *) echo "offsite: RESTIC_REPOSITORY must end with /$MEDMIND_CUSTOMER (one repository per customer)" >&2; exit 1 ;;
esac
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY

PROJECT="${COMPOSE_PROJECT_NAME:-medmind-$MEDMIND_CUSTOMER}"
VOLUME_PATH="$(docker volume inspect -f '{{ .Mountpoint }}' "${PROJECT}_backups")"
# The newest backup must be labelled for this customer (backup.sh writes db-*.meta)
newest_meta="$(ls -1t "$VOLUME_PATH"/db-*.meta 2>/dev/null | head -n 1 || true)"
if [ -n "$newest_meta" ] && ! grep -qx "customer=$MEDMIND_CUSTOMER" "$newest_meta"; then
  echo "offsite: REFUSED — $newest_meta is not labelled customer=$MEDMIND_CUSTOMER" >&2; exit 1
fi

TAG="medmind-$MEDMIND_CUSTOMER"
restic snapshots > /dev/null 2>&1 || restic init
restic backup --tag "$TAG" --host "$TAG" "$VOLUME_PATH"
restic forget --tag "$TAG" --host "$TAG" --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune
restic check --read-data-subset=5%
echo "$(date '+%F %T') offsite: ok ($MEDMIND_CUSTOMER)"
