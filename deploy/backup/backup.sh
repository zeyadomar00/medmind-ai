#!/bin/sh
# MedMind AI — database + file backups (runs in the `backup` service, postgres image).
#
#   backup.sh once      one backup now, then prune
#   backup.sh loop      every day at BACKUP_HOUR (Africa/Cairo), forever
#
# Output in /backups (a volume; copy it off the server with the offsite step in docs 18):
#   db-YYYYmmdd-HHMM.dump        pg_dump custom format (compressed, restorable table by table)
#   db-YYYYmmdd-HHMM.counts      row counts of key tables at backup time (used by verify-restore.sh)
#   db-YYYYmmdd-HHMM.meta        which customer deployment and database this backup belongs to (restore.sh checks it)
#   media-YYYYmmdd-HHMM.tar.gz   uploaded files (MEDIA volume)
#   *.sha256                     checksums
# Retention: daily for BACKUP_KEEP_DAYS, plus the Friday backup for BACKUP_KEEP_WEEKS weeks
# and the 1st-of-month backup for BACKUP_KEEP_MONTHS months (copied into weekly/ and monthly/).
set -eu

: "${PGHOST:=db}" "${PGUSER:?PGUSER missing}" "${PGDATABASE:?PGDATABASE missing}"
: "${MEDMIND_CUSTOMER:?MEDMIND_CUSTOMER missing (every backup is labelled with its customer)}"
: "${BACKUP_DIR:=/backups}" "${MEDIA_DIR:=/media}" "${BACKUP_HOUR:=2}"
: "${BACKUP_KEEP_DAYS:=14}" "${BACKUP_KEEP_WEEKS:=8}" "${BACKUP_KEEP_MONTHS:=12}"
export PGHOST PGUSER PGDATABASE TZ="${TZ:-Africa/Cairo}"
# PGPASSWORD comes from PGPASSWORD_FILE (a Docker secret / file), never from the command line
if [ -n "${PGPASSWORD_FILE:-}" ]; then PGPASSWORD="$(cat "$PGPASSWORD_FILE")"; export PGPASSWORD; fi

umask 077
mkdir -p "$BACKUP_DIR/weekly" "$BACKUP_DIR/monthly"

log() { echo "$(date '+%Y-%m-%dT%H:%M:%S%z') backup: $*"; }

counts() {
  psql -X -A -t -v ON_ERROR_STOP=1 -c "
    select 'crm_patient', count(*) from crm_patient union all
    select 'crm_lead', count(*) from crm_lead union all
    select 'crm_appointment', count(*) from crm_appointment union all
    select 'crm_conversation', count(*) from crm_conversation union all
    select 'crm_message', count(*) from crm_message union all
    select 'crm_staff', count(*) from crm_staff union all
    select 'crm_auditlog', count(*) from crm_auditlog union all
    select 'django_migrations', count(*) from django_migrations" > /tmp/counts.raw || return 1   # no schema yet → no backup
  sort /tmp/counts.raw
}

run_once() {
  stamp="$(date +%Y%m%d-%H%M)"
  tmp="$BACKUP_DIR/.db-$stamp.dump.partial"
  log "starting $stamp (customer $MEDMIND_CUSTOMER)"
  if ! counts > "$BACKUP_DIR/.db-$stamp.counts.partial"; then
    rm -f "$BACKUP_DIR/.db-$stamp.counts.partial"; log "database not ready (no schema yet?) — skipped"; return 1
  fi
  mv "$BACKUP_DIR/.db-$stamp.counts.partial" "$BACKUP_DIR/db-$stamp.counts"
  printf 'customer=%s\ndatabase=%s\ncreated=%s\n' "$MEDMIND_CUSTOMER" "$PGDATABASE" "$(date '+%Y-%m-%dT%H:%M:%S%z')" > "$BACKUP_DIR/db-$stamp.meta"
  pg_dump --format=custom --compress=6 --no-owner --no-privileges --file="$tmp"
  pg_restore --list "$tmp" > /dev/null        # the archive must be readable
  mv "$tmp" "$BACKUP_DIR/db-$stamp.dump"      # only complete dumps get the final name
  (cd "$BACKUP_DIR" && sha256sum "db-$stamp.dump" > "db-$stamp.dump.sha256")
  if [ -d "$MEDIA_DIR" ]; then
    tar -czf "$BACKUP_DIR/media-$stamp.tar.gz" -C "$MEDIA_DIR" .
    (cd "$BACKUP_DIR" && sha256sum "media-$stamp.tar.gz" > "media-$stamp.tar.gz.sha256")
  fi
  # weekly (Friday) and monthly (1st) copies
  if [ "$(date +%u)" = "5" ]; then cp "$BACKUP_DIR/db-$stamp".* "$BACKUP_DIR/weekly/"; fi
  if [ "$(date +%d)" = "01" ]; then cp "$BACKUP_DIR/db-$stamp".* "$BACKUP_DIR/monthly/"; fi
  size="$(du -h "$BACKUP_DIR/db-$stamp.dump" | cut -f1)"
  log "done db-$stamp.dump ($size)"
  prune
}

prune() {
  find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'db-*' -o -name 'media-*' \) -mtime +"$BACKUP_KEEP_DAYS" -delete
  find "$BACKUP_DIR/weekly" -type f -mtime +"$((BACKUP_KEEP_WEEKS * 7))" -delete
  find "$BACKUP_DIR/monthly" -type f -mtime +"$((BACKUP_KEEP_MONTHS * 31))" -delete
  find "$BACKUP_DIR" -maxdepth 1 -name '.db-*.partial' -mmin +120 -delete
}

case "${1:-once}" in
  once) run_once ;;
  loop)
    log "scheduler started (daily at ${BACKUP_HOUR}:00 $TZ)"
    last=""
    while true; do
      today="$(date +%F)"
      if [ "$(date +%H)" -ge "$BACKUP_HOUR" ] && [ "$last" != "$today" ]; then
        if run_once; then last="$today"; else log "FAILED — will retry in 15 minutes"; fi
      fi
      sleep 900
    done ;;
  *) echo "usage: backup.sh once|loop" >&2; exit 2 ;;
esac
