from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from crm.services.seed import FIXTURE, seed_demo


class Command(BaseCommand):
    help = "Load the MedMind demo dataset (export it first with `npm run export-demo`)."

    def add_arguments(self, parser):
        parser.add_argument("--file", default=str(FIXTURE), help="Path to demo.json")

    def handle(self, *args, **opts):
        # seed_demo REPLACES all CRM data with the demo set — never on a real clinic database
        if not settings.ALLOW_DEMO_DATA:
            raise CommandError("Refusing to load demo data: MEDMIND_ALLOW_DEMO_DATA is off (it is off by default when DJANGO_DEBUG=0).")
        path = Path(opts["file"])
        if not path.exists():
            self.stderr.write(self.style.ERROR(f"{path} not found — run `npm run export-demo` in the project root first."))
            return
        result = seed_demo(path)
        self.stdout.write(self.style.SUCCESS("Demo data loaded: " + ", ".join(f"{k}={v}" for k, v in result.items())))
        self.stdout.write("Staff log in with their email and the demo password (see backend/README.md).")
