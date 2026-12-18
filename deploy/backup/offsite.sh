#!/bin/sh
# MedMind AI — copy the backups volume OFF the server, encrypted, with restic.
# Runs on the HOST (cron, after the 02:00 backup), not in a container:
#   30 3 * * *  /srv/medmind/deploy/backup/offsite.sh >> /var/log/medmind-offsite.log 2>&1
#
# Needs (on the host, root-only file /etc/medmind/offsite.env, chmod 600):
#   RESTIC_REPOSITORY=s3:https://<s3-compatible-endpoint>/<bucket>/medmind
#   RESTIC_PASSWORD_FILE=/etc/medmind/restic-password      # keep a copy of this password OFF the server
#   AWS_ACCESS_KEY_ID=...  AWS_SECRET_ACCESS_KEY=...        # bucket-scoped key, write + list only
# restic encrypts client-side (AES-256), so the storage provider never sees readable data.
# NOT VERIFIED yet: needs the bucket and restic installed (docs 18 §4).
set -eu
. /etc/medmind/offsite.env
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY

VOLUME_PATH="$(docker volume inspect -f '{{ .Mountpoint }}' "${COMPOSE_PROJECT_NAME:-medmind}_backups")"
restic snapshots > /dev/null 2>&1 || restic init
restic backup --tag medmind --host medmind "$VOLUME_PATH"
restic forget --tag medmind --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune
restic check --read-data-subset=5%
echo "$(date '+%F %T') offsite: ok"
