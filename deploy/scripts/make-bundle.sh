#!/bin/sh
# MedMind AI — the deploy bundle for one release: everything a customer host needs to run the
# release images, and NOTHING of the application source (finding F8, docs 24).
#
#   sh deploy/scripts/make-bundle.sh v1.4.2   → dist/medmind-deploy-v1.4.2.tar.gz (+ .sha256)
#
# Contents: docker-compose.prod.yml, deploy/caddy, deploy/backup, deploy/scripts,
# deploy/env/production.env.example, deploy/RELEASE. Never: deploy/env/*.env, deploy/secrets,
# backend/, src/ — the extract keeps the host's own env, secrets and release history untouched.
set -eu
RELEASE="${1:?usage: make-bundle.sh <release tag>}"
OUT=dist
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$OUT" "$STAGE/deploy/env"
cp docker-compose.prod.yml "$STAGE/"
cp -R deploy/caddy deploy/backup deploy/scripts "$STAGE/deploy/"
cp deploy/env/production.env.example "$STAGE/deploy/env/"
echo "$RELEASE" > "$STAGE/deploy/RELEASE"
# Defensive: never ship secrets or a filled env file even if they exist in the working tree
find "$STAGE" \( -name '*.env' -o -path '*/secrets/*' \) -type f -exec rm -f {} +

tar -czf "$OUT/medmind-deploy-$RELEASE.tar.gz" -C "$STAGE" .
(cd "$OUT" && sha256sum "medmind-deploy-$RELEASE.tar.gz" > "medmind-deploy-$RELEASE.tar.gz.sha256")
echo "bundle: $OUT/medmind-deploy-$RELEASE.tar.gz"
