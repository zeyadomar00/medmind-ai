"""
Print row counts for every MedMind table (and Django auth users) as JSON.

Used to verify a database migration: run it against the source and the target
and compare — the outputs must be identical. Read-only.

    .venv\\Scripts\\python manage.py db_counts > counts.json
"""
import json

from django.apps import apps
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.db import connection


class Command(BaseCommand):
    help = "Row counts per table (read-only), for migration verification."

    def handle(self, *args, **opts):
        counts = {f"crm.{mdl.__name__}": mdl.objects.count() for mdl in apps.get_app_config("crm").get_models()}
        counts["auth.User"] = get_user_model().objects.count()
        self.stdout.write(json.dumps({"engine": connection.vendor, "counts": dict(sorted(counts.items()))}, indent=2))
