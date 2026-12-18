#!/bin/sh
# MedMind AI — prepare a NEW customer's dedicated deployment on its own host (docs 24 §9, 16 §3).
# Writes deploy/env/production.env and fresh random secrets. No application source change needed.
#
#   ./deploy/scripts/new-customer.sh <slug> <domain> [image-prefix]
#   ./deploy/scripts/new-customer.sh nile-dental app.niledental.com ghcr.io/qnt-tech/medmind
#
# Refuses to overwrite an existing env file or secret: one host = one customer, secrets never reused.
# Afterwards: fill in SMTP, alert recipients and (later) channel credentials in production.env,
# then run ./deploy/scripts/deploy.sh <release> and bootstrap the clinic (docs 20 §3).
set -eu
SLUG="${1:?usage: new-customer.sh <slug> <domain> [image-prefix]}"
DOMAIN="${2:?usage: new-customer.sh <slug> <domain> [image-prefix]}"
PREFIX="${3:-}"
ENV_FILE=deploy/env/production.env
SECRETS=deploy/secrets

echo "$SLUG" | grep -Eqx '[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?' || { echo "slug: lowercase letters, digits, dashes (max 40)" >&2; exit 1; }
echo "$DOMAIN" | grep -Eqx '[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}' || { echo "domain: a host name like app.clinic.com" >&2; exit 1; }
[ ! -e "$ENV_FILE" ] || { echo "$ENV_FILE already exists — this host is already set up for a customer" >&2; exit 1; }
for s in db_password database_url django_secret_key; do
  [ ! -e "$SECRETS/$s" ] || { echo "$SECRETS/$s already exists — refusing to reuse or overwrite secrets" >&2; exit 1; }
done

random() { LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c "$1"; }
umask 077
mkdir -p "$SECRETS" deploy/env

DB_NAME=medmind
DB_USER=medmind
DB_PASSWORD="$(random 40)"
printf '%s' "$DB_PASSWORD" > "$SECRETS/db_password"
printf 'postgres://%s:%s@db:5432/%s' "$DB_USER" "$DB_PASSWORD" "$DB_NAME" > "$SECRETS/database_url"
random 64 > "$SECRETS/django_secret_key"

sed -e "s|^MEDMIND_CUSTOMER=.*|MEDMIND_CUSTOMER=$SLUG|" \
    -e "s|^MEDMIND_IMAGE_PREFIX=.*|MEDMIND_IMAGE_PREFIX=$PREFIX|" \
    -e "s|^COMPOSE_PROJECT_NAME=.*|COMPOSE_PROJECT_NAME=medmind-$SLUG|" \
    -e "s|^POSTGRES_DB=.*|POSTGRES_DB=$DB_NAME|" \
    -e "s|^POSTGRES_USER=.*|POSTGRES_USER=$DB_USER|" \
    -e "s|app\.your-clinic\.example|$DOMAIN|g" \
    deploy/env/production.env.example > "$ENV_FILE"
chmod 600 "$ENV_FILE" "$SECRETS"/*

echo "customer $SLUG prepared:"
echo "  $ENV_FILE           (fill in: DJANGO_EMAIL_*, MEDMIND_ADMINS, ACME_EMAIL; channels later)"
echo "  $SECRETS/{db_password,database_url,django_secret_key}  (random, new — store a copy in QNT's password manager)"
echo "  compose project: medmind-$SLUG   domain: $DOMAIN   images: ${PREFIX:-built from source}"
echo "next: point DNS for $DOMAIN here, then ./deploy/scripts/deploy.sh <release>"
