#!/bin/sh
# MedMind AI — tests for the deployment scripts' customer-isolation rules (findings F3, F4, F8, F9).
# No database, Docker or network needed. Run from the repository root:
#
#   sh deploy/tests/test-scripts.sh
set -u
ROOT="$(pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
pass=0; fail=0
ok()   { pass=$((pass + 1)); echo "  ok   $1"; }
bad()  { fail=$((fail + 1)); echo "  FAIL $1"; }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

# A host folder as the deploy bundle would leave it (no application source)
host() {
  d="$WORK/$1"; mkdir -p "$d/deploy/env"
  cp "$ROOT/docker-compose.prod.yml" "$d/"
  cp -R "$ROOT/deploy/scripts" "$ROOT/deploy/backup" "$ROOT/deploy/caddy" "$d/deploy/"
  cp "$ROOT/deploy/env/production.env.example" "$d/deploy/env/"
  echo "$d"
}

echo "syntax"
for f in deploy/scripts/*.sh deploy/backup/*.sh; do check "sh -n $f" "sh -n '$f'"; done

echo "new-customer.sh (F9: independent credentials per customer)"
A="$(host a)"; B="$(host b)"
(cd "$A" && sh deploy/scripts/new-customer.sh nile-dental app.niledental.example >/dev/null 2>&1)
check "env file written" "[ -f '$A/deploy/env/production.env' ]"
check "customer slug set" "grep -qx 'MEDMIND_CUSTOMER=nile-dental' '$A/deploy/env/production.env'"
check "compose project named after customer" "grep -qx 'COMPOSE_PROJECT_NAME=medmind-nile-dental' '$A/deploy/env/production.env'"
check "domain filled in hosts, CSRF and URLs" "! grep -q 'app.your-clinic.example' '$A/deploy/env/production.env' && grep -qx 'DJANGO_CSRF_TRUSTED_ORIGINS=https://app.niledental.example' '$A/deploy/env/production.env'"
check "secret files created, non-empty" "[ -s '$A/deploy/secrets/db_password' ] && [ -s '$A/deploy/secrets/django_secret_key' ] && [ -s '$A/deploy/secrets/database_url' ]"
check "database_url uses the generated password" "grep -q \"\$(cat '$A/deploy/secrets/db_password')@db:5432/medmind\" '$A/deploy/secrets/database_url'"
check "refuses to run twice on one host" "! (cd '$A' && sh deploy/scripts/new-customer.sh other app.other.example >/dev/null 2>&1)"
check "invalid slug refused" "! (cd '$B' && sh deploy/scripts/new-customer.sh 'Bad Slug' app.x.example >/dev/null 2>&1)"
(cd "$B" && sh deploy/scripts/new-customer.sh other-clinic app.other.example >/dev/null 2>&1)
check "two customers never share secrets" "! cmp -s '$A/deploy/secrets/django_secret_key' '$B/deploy/secrets/django_secret_key' && ! cmp -s '$A/deploy/secrets/db_password' '$B/deploy/secrets/db_password'"

echo "make-bundle.sh (F8: no source code or secrets in the deploy bundle)"
S="$WORK/src"; mkdir -p "$S"
cp -R "$ROOT/deploy" "$ROOT/docker-compose.prod.yml" "$S/"
mkdir -p "$S/deploy/secrets" "$S/backend" "$S/src"
echo secret > "$S/deploy/secrets/db_password"; echo "X=1" > "$S/deploy/env/production.env"; echo code > "$S/backend/app.py"
(cd "$S" && sh deploy/scripts/make-bundle.sh v9.9.9 >/dev/null 2>&1)
LIST="$(tar -tzf "$S/dist/medmind-deploy-v9.9.9.tar.gz" 2>/dev/null)"
check "bundle built with checksum" "[ -s '$S/dist/medmind-deploy-v9.9.9.tar.gz.sha256' ]"
check "bundle has compose file and RELEASE" "echo \"\$LIST\" | grep -q 'docker-compose.prod.yml' && echo \"\$LIST\" | grep -q 'deploy/RELEASE'"
check "bundle has no secrets" "! echo \"\$LIST\" | grep -q 'secrets/'"
check "bundle has no filled env file" "! echo \"\$LIST\" | grep -q 'production.env\$'"
check "bundle has no application source" "! echo \"\$LIST\" | grep -qE '(^|/)(backend|src)/'"

echo "offsite.sh (F4: one restic repository per customer)"
cat > "$WORK/off1.env" <<EOF
MEDMIND_CUSTOMER=nile-dental
RESTIC_REPOSITORY=s3:https://s3.example/bucket/other-clinic
RESTIC_PASSWORD_FILE=/dev/null
EOF
OUT="$(OFFSITE_ENV="$WORK/off1.env" sh deploy/backup/offsite.sh 2>&1)"; rc=$?
check "repository of another customer refused" "[ $rc -ne 0 ] && echo \"\$OUT\" | grep -q 'must end with /nile-dental'"
sed 's/^MEDMIND_CUSTOMER=.*/MEDMIND_CUSTOMER=Bad_Slug/' "$WORK/off1.env" > "$WORK/off2.env"
OUT="$(OFFSITE_ENV="$WORK/off2.env" sh deploy/backup/offsite.sh 2>&1)"; rc=$?
check "invalid customer slug refused" "[ $rc -ne 0 ] && echo \"\$OUT\" | grep -q 'must be a slug'"
OUT="$(OFFSITE_ENV="$WORK/missing.env" sh deploy/backup/offsite.sh 2>&1)"; rc=$?
check "missing config refused" "[ $rc -ne 0 ]"

echo "backup.sh / restore.sh (F4: backups are labelled and never restored into another customer)"
OUT="$(PGUSER=u PGDATABASE=medmind BACKUP_DIR="$WORK/bk" sh deploy/backup/backup.sh once 2>&1)"; rc=$?
check "backup refuses to run without a customer label" "[ $rc -ne 0 ] && echo \"\$OUT\" | grep -q 'MEDMIND_CUSTOMER missing'"
mkdir -p "$WORK/bk"; echo x > "$WORK/bk/db-1.dump"
printf 'customer=other-clinic\n' > "$WORK/bk/db-1.meta"
OUT="$(MEDMIND_CUSTOMER=nile-dental PGUSER=u PGDATABASE=medmind BACKUP_DIR="$WORK/bk" sh deploy/backup/restore.sh db-1.dump --confirm medmind 2>&1)"; rc=$?
check "restore of another customer's backup refused (exit 4)" "[ $rc -eq 4 ] && echo \"\$OUT\" | grep -q 'belongs to .other-clinic'"
echo x > "$WORK/bk/db-2.dump"
OUT="$(MEDMIND_CUSTOMER=nile-dental PGUSER=u PGDATABASE=medmind BACKUP_DIR="$WORK/bk" sh deploy/backup/restore.sh db-2.dump --confirm medmind 2>&1)"; rc=$?
check "unlabelled backup refused without explicit acceptance" "[ $rc -eq 4 ]"
OUT="$(MEDMIND_CUSTOMER=nile-dental PGUSER=u PGDATABASE=medmind BACKUP_DIR="$WORK/bk" sh deploy/backup/restore.sh db-1.dump --confirm medmind --accept-customer wrong 2>&1)"; rc=$?
check "acceptance must name the label exactly" "[ $rc -eq 4 ]"
printf 'customer=nile-dental\n' > "$WORK/bk/db-1.meta"
OUT="$(MEDMIND_CUSTOMER=nile-dental PGUSER=u PGDATABASE=medmind BACKUP_DIR="$WORK/bk" sh deploy/backup/restore.sh db-1.dump --confirm medmind 2>&1)"; rc=$?
check "own backup passes the label check (then stops at the checksum)" "[ $rc -ne 4 ] && ! echo \"\$OUT\" | grep -q REFUSED"
OUT="$(MEDMIND_CUSTOMER=nile-dental PGUSER=u PGDATABASE=medmind BACKUP_DIR="$WORK/bk" sh deploy/backup/restore.sh db-1.dump --confirm wrongdb 2>&1)"; rc=$?
check "restore needs the database name typed" "[ $rc -eq 2 ]"

echo "deploy.sh (F3/F9: customer identity required)"
C="$(host c)"; (cd "$C" && sh deploy/scripts/new-customer.sh c-clinic app.c.example >/dev/null 2>&1)
sed -i.bak 's/^MEDMIND_CUSTOMER=.*/MEDMIND_CUSTOMER=/' "$C/deploy/env/production.env"
OUT="$(cd "$C" && sh deploy/scripts/deploy.sh v1.0.0 2>&1)"; rc=$?
check "deploy refuses without customer slug" "[ $rc -ne 0 ] && echo \"\$OUT\" | grep -q 'MEDMIND_CUSTOMER'"
sed -i.bak 's/^MEDMIND_CUSTOMER=.*/MEDMIND_CUSTOMER=c-clinic/; s|^MEDMIND_IMAGE_PREFIX=.*|MEDMIND_IMAGE_PREFIX=ghcr.io/qnt/medmind|' "$C/deploy/env/production.env"
echo v0.9.0 > "$C/deploy/RELEASE"
OUT="$(cd "$C" && sh deploy/scripts/deploy.sh v1.0.0 2>&1)"; rc=$?
check "registry deploy refuses a bundle of another release" "[ $rc -ne 0 ] && echo \"\$OUT\" | grep -q 'bundle is for'"

echo
echo "deploy script tests: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
