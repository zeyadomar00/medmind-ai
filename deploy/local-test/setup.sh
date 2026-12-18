#!/bin/sh
# Prepare the local production-like test stack: env file + fresh random test secrets.
# Never overwrites existing files. Run from the repository root:  sh deploy/local-test/setup.sh
set -eu
cd "$(dirname "$0")"
[ -f localtest.env ] || { cp localtest.env.example localtest.env; echo "created deploy/local-test/localtest.env"; }
umask 077
mkdir -p secrets
rand() { head -c 64 /dev/urandom | od -An -tx1 | tr -d ' \n' | cut -c1-"$1" | tr -d '\n'; }
if [ ! -f secrets/db_password ]; then
  rand 40 > secrets/db_password
  printf 'postgres://medmind:%s@db:5432/medmind' "$(cat secrets/db_password)" > secrets/database_url
  rand 64 > secrets/django_secret_key
  chmod 644 secrets/*   # readable by the non-root container users; the folder stays private
  echo "generated test secrets in deploy/local-test/secrets (git-ignored)"
else
  echo "secrets already exist — left unchanged"
fi
echo 'Start:  docker compose -p medmind-localtest -f docker-compose.prod.yml -f deploy/local-test/docker-compose.local-test.yml --env-file deploy/local-test/localtest.env up -d --build'
