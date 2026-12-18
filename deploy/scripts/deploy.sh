#!/bin/sh
# MedMind AI — deploy a release to THIS customer's dedicated deployment (run in the deploy folder on its host).
#
#   ./deploy/scripts/deploy.sh v1.4.2
#
# Two modes, chosen by MEDMIND_IMAGE_PREFIX in deploy/env/production.env (docs 16, 24):
#   registry  (prefix set)   pull the release images QNT built in CI; the folder holds only the deploy
#                            bundle (deploy.yml ships it). No source code on the host.
#   source    (prefix empty) check out the git tag and build images here (QNT-managed hosts, local tests).
#
# Steps: configuration checks → images → preflight → fresh backup → start (migrations run first) →
# wait for health → preflight with services. Records the release for rollback and the history
# line for QNT's deployment register (deploy/.releases/history.log).
set -eu
RELEASE="${1:?usage: deploy.sh <release tag>}"
ENV_FILE="${ENV_FILE:-deploy/env/production.env}"
COMPOSE="docker compose -f docker-compose.prod.yml --env-file $ENV_FILE"
STATE=deploy/.releases
mkdir -p "$STATE"

log() { echo "$(date '+%F %T') deploy: $*"; }
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }

[ -f "$ENV_FILE" ] || { echo "missing $ENV_FILE (run deploy/scripts/new-customer.sh first)" >&2; exit 1; }
for s in db_password database_url django_secret_key; do
  [ -s "deploy/secrets/$s" ] || { echo "missing deploy/secrets/$s" >&2; exit 1; }
done
CUSTOMER="$(env_value MEDMIND_CUSTOMER)"
echo "$CUSTOMER" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?' || { echo "MEDMIND_CUSTOMER in $ENV_FILE must be this customer's slug" >&2; exit 1; }
PREFIX="$(env_value MEDMIND_IMAGE_PREFIX)"

previous="$(cat "$STATE/current" 2>/dev/null || true)"
export MEDMIND_RELEASE="$RELEASE"
if [ -n "$PREFIX" ]; then
  MODE=registry
  bundled="$(cat deploy/RELEASE 2>/dev/null || true)"
  [ "$bundled" = "$RELEASE" ] || { echo "deploy bundle is for '${bundled:-unknown}', not $RELEASE — ship the $RELEASE bundle first" >&2; exit 1; }
  log "[$CUSTOMER] deploying $RELEASE from $PREFIX (previous: ${previous:-none})"
  $COMPOSE pull --quiet migrate backend worker frontend
  BUILD_FLAG=--no-build
else
  MODE=source
  log "[$CUSTOMER] deploying $RELEASE from source (previous: ${previous:-none})"
  git fetch --tags --quiet
  git -c advice.detachedHead=false checkout --quiet "refs/tags/$RELEASE"
  $COMPOSE build --pull
  BUILD_FLAG=
fi

record() { echo "$(date '+%Y-%m-%dT%H:%M:%S%z') customer=$CUSTOMER release=$RELEASE previous=${previous:-none} mode=$MODE result=$1" >> "$STATE/history.log"; }

log "preflight"
$COMPOSE run --rm --no-deps backend preflight --skip-services || { record preflight-failed; exit 1; }

if $COMPOSE ps --status running --services 2>/dev/null | grep -qx db; then
  log "backup before migrating"
  $COMPOSE exec -T backup /bin/sh /scripts/backup.sh once || { record backup-failed; exit 1; }
fi

$COMPOSE up -d $BUILD_FLAG --remove-orphans
log "waiting for health"
i=0
until $COMPOSE exec -T backend python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health/ready/', timeout=4).status==200 else 1)" 2>/dev/null; do
  i=$((i + 1)); [ $i -gt 30 ] && { record unhealthy; log "NOT HEALTHY after 150 s — run deploy/scripts/rollback.sh"; exit 1; }
  sleep 5
done
$COMPOSE run --rm --no-deps backend preflight || { record checks-failed-after-start; log "running but checks failed — see output above, or roll back"; exit 1; }
echo "$previous" > "$STATE/previous"
echo "$RELEASE" > "$STATE/current"
record live
log "[$CUSTOMER] $RELEASE is live. Run the smoke checklist (docs 17 §6) and update the deployment register (deploy/scripts/register-entry.sh)."
