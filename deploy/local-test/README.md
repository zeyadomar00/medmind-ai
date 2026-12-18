# Local production-like test stack

The **real production compose file** with PostgreSQL 17, gunicorn, the worker, Caddy (HTTPS with Caddy's local CA) and the backup service, bound to `127.0.0.1:8443` only. Free: no domain, server or account needed. Synthetic data only.

```sh
sh deploy/local-test/setup.sh          # env file + fresh test secrets (never overwrites)
C="docker compose -p medmind-localtest -f docker-compose.prod.yml -f deploy/local-test/docker-compose.local-test.yml --env-file deploy/local-test/localtest.env"
$C up -d --build
$C run --rm backend bootstrap_clinic --clinic-en "Pilot Test Clinic" --clinic-ar "عيادة تجريبية" \
  --branch-en "Main" --branch-ar "الرئيسي" --owner-en "Test Owner" --owner-ar "مالك تجريبي" --owner-email owner@example.com --print-link
# --print-link shows the one-time "set your password" link (local testing only; in production it is e-mailed)
```

Open `https://localhost:8443` (accept Caddy's local certificate once in your browser).

Useful checks:

```sh
curl -sk https://localhost:8443/api/v1/health/ready/
$C exec backup /bin/sh /scripts/backup.sh once          # labelled backup
$C exec backup /bin/sh /scripts/verify-restore.sh       # restore into a scratch DB and compare row counts
$C run --rm backend test crm --noinput                  # full test suite on PostgreSQL 17
$C run --rm backend preflight                           # blocks only "real domain" here, as expected
```

`preflight` correctly refuses `localhost` as a production domain; that is the only expected block.
