#!/bin/sh
# MedMind AI — return THIS customer's deployment to the previous release (code only).
#
#   ./deploy/scripts/rollback.sh            previous release recorded by deploy.sh
#   ./deploy/scripts/rollback.sh v0.9.2     a specific tag
#
# Registry mode (MEDMIND_IMAGE_PREFIX set): the previous images are pulled again; the current deploy
# bundle's compose file is reused (compose files stay compatible across minor releases; if release
# notes say otherwise, ship the older bundle first). Source mode: checks out the older tag and builds.
# Database: migrations in MedMind only add tables/columns, so older code runs on the newer schema.
# If the release notes say otherwise, restore the pre-deploy backup (docs 18, "Full restore").
set -eu
ENV_FILE="${ENV_FILE:-deploy/env/production.env}"
COMPOSE="docker compose -f docker-compose.prod.yml --env-file $ENV_FILE"
STATE=deploy/.releases
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }

target="${1:-$(cat "$STATE/previous" 2>/dev/null || true)}"
[ -n "$target" ] || { echo "no previous release recorded; pass a tag" >&2; exit 1; }
CUSTOMER="$(env_value MEDMIND_CUSTOMER)"
current="$(cat "$STATE/current" 2>/dev/null || true)"
echo "rollback [$CUSTOMER]: ${current:-?} → $target"
export MEDMIND_RELEASE="$target"
if [ -n "$(env_value MEDMIND_IMAGE_PREFIX)" ]; then
  $COMPOSE pull --quiet migrate backend worker frontend
  $COMPOSE up -d --no-build --remove-orphans
  mode=registry
else
  git fetch --tags --quiet
  git -c advice.detachedHead=false checkout --quiet "refs/tags/$target"
  $COMPOSE up -d --build --remove-orphans
  mode=source
fi
echo "$target" > "$STATE/current"
echo "$(date '+%Y-%m-%dT%H:%M:%S%z') customer=$CUSTOMER release=$target previous=${current:-none} mode=$mode result=rollback" >> "$STATE/history.log"
echo "rollback: done — check https://<domain>/api/v1/health/ready/ and sign in."
