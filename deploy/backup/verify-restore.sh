#!/bin/sh
# MedMind AI — recovery test. Restores a backup into a SCRATCH database and checks it.
# Never touches the live database.
#
#   verify-restore.sh                 newest backup
#   verify-restore.sh db-20270101-0200.dump
#
# Checks: checksum, archive readable, restore completes, row counts equal the counts recorded
# at backup time, migrations table present. Prints the time the restore took (RTO evidence).
set -eu

: "${PGHOST:=db}" "${PGUSER:?PGUSER missing}" "${BACKUP_DIR:=/backups}"
export PGHOST PGUSER
if [ -n "${PGPASSWORD_FILE:-}" ]; then PGPASSWORD="$(cat "$PGPASSWORD_FILE")"; export PGPASSWORD; fi
SCRATCH="medmind_restore_check"

file="${1:-$(ls -1t "$BACKUP_DIR"/db-*.dump 2>/dev/null | head -n 1)}"
[ -n "$file" ] || { echo "verify: no backups in $BACKUP_DIR" >&2; exit 1; }
case "$file" in /*) ;; *) file="$BACKUP_DIR/$file" ;; esac
base="${file%.dump}"
echo "verify: $file"

(cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256")
pg_restore --list "$file" > /dev/null

start=$(date +%s)
psql -X -q -d postgres -v ON_ERROR_STOP=1 -c "drop database if exists $SCRATCH" -c "create database $SCRATCH"
pg_restore --no-owner --no-privileges --exit-on-error -d "$SCRATCH" "$file"
took=$(( $(date +%s) - start ))

PGDATABASE="$SCRATCH" psql -X -A -t -v ON_ERROR_STOP=1 -c "
  select 'crm_patient', count(*) from crm_patient union all
  select 'crm_lead', count(*) from crm_lead union all
  select 'crm_appointment', count(*) from crm_appointment union all
  select 'crm_conversation', count(*) from crm_conversation union all
  select 'crm_message', count(*) from crm_message union all
  select 'crm_staff', count(*) from crm_staff union all
  select 'crm_auditlog', count(*) from crm_auditlog union all
  select 'django_migrations', count(*) from django_migrations" | sort > /tmp/restored.counts

status=0
if [ -f "$base.counts" ]; then
  if diff -u "$base.counts" /tmp/restored.counts; then
    echo "verify: row counts match the backup manifest"
  else
    echo "verify: WARNING row counts differ from the manifest (writes between the count and the dump are possible during clinic hours)"
    status=3
  fi
else
  echo "verify: no manifest next to the dump; counts:"; cat /tmp/restored.counts
fi
psql -X -q -d postgres -c "drop database if exists $SCRATCH"
echo "verify: restore OK in ${took}s"
owner="$(sed -n 's/^customer=//p' "$base.meta" 2>/dev/null || true)"
if [ -n "${MEDMIND_CUSTOMER:-}" ] && [ -n "$owner" ] && [ "$owner" != "$MEDMIND_CUSTOMER" ]; then
  echo "verify: WARNING this backup is labelled for customer '$owner', not '$MEDMIND_CUSTOMER'"; status=5
fi
# Recorded for /system/status ("last recovery test") and the deployment register
result=ok; [ $status -eq 0 ] || result="warning-$status"
printf 'at=%s\nfile=%s\nresult=%s\nseconds=%s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$(basename "$file")" "$result" "$took" > "$BACKUP_DIR/.last-verify"
exit $status
