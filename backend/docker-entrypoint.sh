#!/bin/sh
# web      gunicorn on :8000 (workers = GUNICORN_WORKERS, default 3)
# worker   background worker (messages, AI jobs, automations, health alerts, heartbeat)
# migrate  apply migrations + create the cache table, then exit (run deliberately on each release)
# anything else is passed to manage.py, e.g. `preflight`, `bootstrap_clinic ...`, `check --deploy`
set -eu

# Secrets may be mounted as files (Docker secrets): FOO_FILE=/run/secrets/foo → FOO
for var in DJANGO_SECRET_KEY DATABASE_URL DJANGO_EMAIL_HOST_PASSWORD WHATSAPP_ACCESS_TOKEN META_APP_SECRET \
           MESSENGER_PAGE_ACCESS_TOKEN INSTAGRAM_ACCESS_TOKEN TWILIO_AUTH_TOKEN ANTHROPIC_API_KEY; do
  eval "file=\${${var}_FILE:-}"
  if [ -n "$file" ] && [ -f "$file" ]; then
    eval "export $var=\"\$(cat \"$file\")\""
  fi
done

case "${1:-web}" in
  web)
    # Publish the collected admin assets to the shared volume the proxy serves
    if [ -d /app/staticfiles-shared ] && [ -w /app/staticfiles-shared ]; then
      cp -r /app/staticfiles/. /app/staticfiles-shared/
    fi
    exec gunicorn config.wsgi:application \
      --bind 0.0.0.0:8000 \
      --workers "${GUNICORN_WORKERS:-3}" \
      --threads "${GUNICORN_THREADS:-2}" \
      --timeout "${GUNICORN_TIMEOUT:-60}" \
      --graceful-timeout 30 \
      --max-requests 2000 --max-requests-jitter 200 \
      --forwarded-allow-ips "*" \
      --no-control-socket \
      --access-logfile - \
      --access-logformat '%(h)s "%(m)s %(U)s" %(s)s %(b)s %(M)sms'
    ;;
  worker)
    exec python manage.py run_worker --interval "${WORKER_INTERVAL:-5}"
    ;;
  migrate)
    python manage.py migrate --noinput
    python manage.py createcachetable
    exec python manage.py check --deploy --fail-level ERROR
    ;;
  *)
    exec python manage.py "$@"
    ;;
esac
