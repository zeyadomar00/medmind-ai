#!/bin/sh
# MedMind AI — restore a backup INTO THE LIVE DATABASE. Destructive: replaces current data.
# Follow docs/production/18_BACKUP_AND_RECOVERY.md (stop web + worker, take a fresh backup first).
#
#   restore.sh db-20270101-0200.dump --confirm <database name>
set -eu

: "${PGHOST:=db}" "${PGUSER:?PGUSER missing}" "${PGDATABASE:?PGDATABASE missing}" "${BACKUP_DIR:=/backups}"
export PGHOST PGUSER PGDATABASE
if [ -n "${PGPASSWORD_FILE:-}" ]; then PGPASSWORD="$(cat "$PGPASSWORD_FILE")"; export PGPASSWORD; fi

file="${1:-}"; flag="${2:-}"; confirm="${3:-}"
if [ -z "$file" ] || [ "$flag" != "--confirm" ] || [ "$confirm" != "$PGDATABASE" ]; then
  echo "usage: restore.sh <backup file> --confirm $PGDATABASE" >&2
  echo "This replaces every table in '$PGDATABASE'. Stop the backend and worker first." >&2
  exit 2
fi
case "$file" in /*) ;; *) file="$BACKUP_DIR/$file" ;; esac

(cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256")
pg_restore --list "$file" > /dev/null
echo "restore: $file → $PGDATABASE"
pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction -d "$PGDATABASE" "$file"
echo "restore: done. Start the backend, check /api/v1/health/ready/ and sign in before reopening to staff."
