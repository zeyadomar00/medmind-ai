#!/bin/sh
# MedMind AI — deploy a tagged release on the server (run from the repository root on the server).
#
#   ./deploy/scripts/deploy.sh v1.0.0
#
# Steps: check out the tag → build images → configuration preflight → fresh database backup →
# start (migrations run first) → wait for health → smoke test. Records the release for rollback.
set -eu
RELEASE="${1:?usage: deploy.sh <git tag>}"
ENV_FILE="${ENV_FILE:-deploy/env/production.env}"
COMPOSE="docker compose -f docker-compose.prod.yml --env-file $ENV_FILE"
STATE=deploy/.releases
mkdir -p "$STATE"

log() { echo "$(date '+%F %T') deploy: $*"; }

[ -f "$ENV_FILE" ] || { echo "missing $ENV_FILE" >&2; exit 1; }
for s in db_password database_url django_secret_key; do
  [ -s "deploy/secrets/$s" ] || { echo "missing deploy/secrets/$s" >&2; exit 1; }
done

previous="$(cat "$STATE/current" 2>/dev/null || true)"
log "deploying $RELEASE (previous: ${previous:-none})"
git fetch --tags --quiet
git -c advice.detachedHead=false checkout --quiet "refs/tags/$RELEASE"

export MEDMIND_RELEASE="$RELEASE"
$COMPOSE build --pull
log "preflight"
$COMPOSE run --rm --no-deps -e MEDMIND_RELEASE="$RELEASE" backend preflight --skip-services

if $COMPOSE ps --status running --services 2>/dev/null | grep -qx db; then
  log "backup before migrating"
  $COMPOSE exec -T backup /bin/sh /scripts/backup.sh once
fi

$COMPOSE up -d --remove-orphans
log "waiting for health"
i=0
until $COMPOSE exec -T backend python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health/ready/', timeout=4).status==200 else 1)" 2>/dev/null; do
  i=$((i + 1)); [ $i -gt 30 ] && { log "NOT HEALTHY after 150 s — run deploy/scripts/rollback.sh"; exit 1; }
  sleep 5
done
$COMPOSE run --rm --no-deps backend preflight
echo "$previous" > "$STATE/previous"
echo "$RELEASE" > "$STATE/current"
log "$RELEASE is live. Sign in and run the smoke checklist (docs 17)."
