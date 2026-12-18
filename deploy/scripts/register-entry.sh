#!/bin/sh
# MedMind AI — one line for QNT's DEPLOYMENT REGISTER (docs 24 §7, finding F9), printed as CSV.
# Run on the customer's host after a deploy or a restore test; paste the line into the register
# (template: docs/production/templates/DEPLOYMENT_REGISTER.csv).
#
#   ./deploy/scripts/register-entry.sh            CSV line
#   ./deploy/scripts/register-entry.sh --header   column names
#
# Reads only names and dates: never secrets, tokens or anything from the clinic's database.
set -eu
ENV_FILE="${ENV_FILE:-deploy/env/production.env}"
COMPOSE="docker compose -f docker-compose.prod.yml --env-file $ENV_FILE"
HEADER="customer,domain,release,deployed_at,image_mode,last_backup,last_restore_test,restore_result,channels,ai_provider,recorded_at"
[ "${1:-}" = "--header" ] && { echo "$HEADER"; exit 0; }
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }

customer="$(env_value MEDMIND_CUSTOMER)"
domain="$(env_value MEDMIND_DOMAIN)"
release="$(cat deploy/.releases/current 2>/dev/null || echo none)"
deployed="$(grep " release=$release " deploy/.releases/history.log 2>/dev/null | grep 'result=live' | tail -n 1 | cut -d' ' -f1 || true)"
mode=source; [ -n "$(env_value MEDMIND_IMAGE_PREFIX)" ] && mode=registry
# Channel NAMES that have a token configured (values are never printed)
channels=""
[ -n "$(env_value WHATSAPP_ACCESS_TOKEN)" ] && channels="${channels}whatsapp "
[ -n "$(env_value MESSENGER_PAGE_ACCESS_TOKEN)" ] && channels="${channels}messenger "
[ -n "$(env_value INSTAGRAM_ACCESS_TOKEN)" ] && channels="${channels}instagram "
[ -n "$(env_value TWILIO_AUTH_TOKEN)" ] && channels="${channels}sms "
channels="$(echo "${channels:-none}" | sed 's/ *$//; s/ /+/g')"
ai="$(env_value MEDMIND_AI_PROVIDER)"
# Newest backup and last restore test, read inside the backup container (the volume is not on the host path)
info="$($COMPOSE exec -T backup sh -c 'ls -1t /backups/db-*.dump 2>/dev/null | head -n 1 | xargs -r basename; echo "|"; cat /backups/.last-verify 2>/dev/null' 2>/dev/null || true)"
last_backup="$(echo "$info" | sed -n '1p' | sed 's/|//')"
verify_at="$(echo "$info" | sed -n 's/^at=//p')"
verify_result="$(echo "$info" | sed -n 's/^result=//p')"
echo "$customer,$domain,$release,${deployed:-unknown},$mode,${last_backup:-none},${verify_at:-never},${verify_result:-none},$channels,${ai:-rules},$(date '+%Y-%m-%dT%H:%M:%S%z')"
