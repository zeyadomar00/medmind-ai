from django.core.management.base import BaseCommand

from crm.services.automations import run_scheduled


class Command(BaseCommand):
    help = "Run time-based automations (not booked after X hours, appointment reminders, inactive patients). Schedule every 15 minutes."

    def handle(self, *args, **opts):
        n = run_scheduled()
        self.stdout.write(self.style.SUCCESS(f"Processed {n} record(s)."))
