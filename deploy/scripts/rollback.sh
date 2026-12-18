#!/bin/sh
# MedMind AI — return to the previous release (code only).
#
#   ./deploy/scripts/rollback.sh            previous release recorded by deploy.sh
#   ./deploy/scripts/rollback.sh v0.9.2     a specific tag
#
# Database: migrations in MedMind only add tables/columns, so older code runs on the newer schema.
# If a release notes say otherwise, restore the pre-deploy backup (docs 18, "Full restore").
set -eu
ENV_FILE="${ENV_FILE:-deploy/env/production.env}"
target="${1:-$(cat deploy/.releases/previous 2>/dev/null || true)}"
[ -n "$target" ] || { echo "no previous release recorded; pass a tag" >&2; exit 1; }
echo "rollback: → $target"
git fetch --tags --quiet
git -c advice.detachedHead=false checkout --quiet "refs/tags/$target"
export MEDMIND_RELEASE="$target"
docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" up -d --build --remove-orphans
echo "$target" > deploy/.releases/current
echo "rollback: done — check https://<domain>/api/v1/health/ready/ and sign in."
