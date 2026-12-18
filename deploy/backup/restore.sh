#!/bin/sh
# MedMind AI — restore a backup INTO THE LIVE DATABASE. Destructive: replaces current data.
# Follow docs/production/18_BACKUP_AND_RECOVERY.md (stop web + worker, take a fresh backup first).
#
#   restore.sh db-20270101-0200.dump --confirm <database name>
#   restore.sh <file> --confirm <database name> --accept-customer <slug>   (only to take over a backup
#                     labelled with a different customer slug, e.g. after the slug was renamed)
#
# Customer isolation: a backup is restored only into the deployment of the customer it belongs to
# (db-*.meta written by backup.sh). A backup without a label is refused unless --accept-customer is given.
set -eu

: "${PGHOST:=db}" "${PGUSER:?PGUSER missing}" "${PGDATABASE:?PGDATABASE missing}" "${BACKUP_DIR:=/backups}"
: "${MEDMIND_CUSTOMER:?MEDMIND_CUSTOMER missing}"
export PGHOST PGUSER PGDATABASE
if [ -n "${PGPASSWORD_FILE:-}" ]; then PGPASSWORD="$(cat "$PGPASSWORD_FILE")"; export PGPASSWORD; fi

file="${1:-}"; flag="${2:-}"; confirm="${3:-}"; accept_flag="${4:-}"; accept="${5:-}"
if [ -z "$file" ] || [ "$flag" != "--confirm" ] || [ "$confirm" != "$PGDATABASE" ]; then
  echo "usage: restore.sh <backup file> --confirm $PGDATABASE" >&2
  echo "This replaces every table in '$PGDATABASE'. Stop the backend and worker first." >&2
  exit 2
fi
case "$file" in /*) ;; *) file="$BACKUP_DIR/$file" ;; esac

meta="${file%.dump}.meta"
owner="$(sed -n 's/^customer=//p' "$meta" 2>/dev/null || true)"
if [ "$owner" != "$MEDMIND_CUSTOMER" ]; then
  if [ "$accept_flag" = "--accept-customer" ] && [ -n "$accept" ] && [ "$accept" = "${owner:-unlabelled}" ]; then
    echo "restore: taking over a backup labelled '${owner:-unlabelled}' into customer '$MEDMIND_CUSTOMER' (explicitly accepted)"
  else
    echo "restore: REFUSED — this backup belongs to '${owner:-unlabelled}', this deployment is '$MEDMIND_CUSTOMER'." >&2
    echo "Restoring one customer's data into another customer's deployment is never allowed." >&2
    echo "Only if it is the same customer under another label: add --accept-customer ${owner:-unlabelled}" >&2
    exit 4
  fi
fi

(cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256")
pg_restore --list "$file" > /dev/null
echo "restore: $file → $PGDATABASE"
pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction -d "$PGDATABASE" "$file"
echo "restore: done. Start the backend, check /api/v1/health/ready/ and sign in before reopening to staff."
