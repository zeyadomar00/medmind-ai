# MedMind AI — Django API + worker image.
#   docker build -t medmind-backend ./backend
# One image, three roles (see docker-entrypoint.sh): web | worker | migrate | <any manage.py command>
FROM python:3.13-slim AS build
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app
COPY requirements.txt requirements-prod.txt ./
RUN python -m venv /venv && /venv/bin/pip install -r requirements-prod.txt

FROM python:3.13-slim
ENV PATH="/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DJANGO_DEBUG=0 \
    DJANGO_STATIC_ROOT=/app/staticfiles \
    DJANGO_MEDIA_ROOT=/data/media \
    TZ=Africa/Cairo
# Debian security updates for the base image's packages (glibc, openssl, …)
RUN apt-get update && apt-get -y upgrade --no-install-recommends && rm -rf /var/lib/apt/lists/*
# Unprivileged user; the app code is read-only for it
RUN groupadd --system --gid 10001 medmind && useradd --system --uid 10001 --gid medmind --home /app --shell /usr/sbin/nologin medmind \
 && mkdir -p /data/media /app/staticfiles /app/staticfiles-shared && chown -R medmind:medmind /data /app/staticfiles /app/staticfiles-shared
COPY --from=build /venv /venv
# The app never installs packages at runtime: remove pip/ensurepip (their vendored libraries carry CVEs)
RUN rm -rf /venv/lib/python3.13/site-packages/pip /venv/lib/python3.13/site-packages/pip-* /venv/bin/pip* \
           /usr/local/lib/python3.13/site-packages/pip /usr/local/lib/python3.13/site-packages/pip-* /usr/local/bin/pip* \
           /usr/local/lib/python3.13/ensurepip
WORKDIR /app
COPY --chown=root:root . .
COPY --chown=root:root --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# Admin static files are collected at build time (no secrets needed for this step)
RUN DJANGO_SECRET_KEY=build-only-placeholder-not-used-at-runtime-000000000000000 python manage.py collectstatic --noinput -v 0 \
 && chown -R medmind:medmind /app/staticfiles
USER medmind
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health/', timeout=4).status == 200 else 1)" || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["web"]
