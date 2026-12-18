"""
Background worker: outbound message retries, AI receptionist suggestions, automation sweeps and retries.

    python manage.py run_worker            # loop forever (run it as a service next to the web server)
    python manage.py run_worker --once     # one pass (cron / tests)

Safe to run more than one copy: outbound rows and jobs are claimed with a conditional UPDATE,
and automation runs are de-duplicated by a unique key.
"""
import logging
import time
from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from crm import models as m
from crm import ops
from crm.services import automations, messaging

log = logging.getLogger("crm.worker")


def run_jobs(limit: int = 50) -> int:
    from crm.ai import receptionist

    now = timezone.now()
    done = 0
    for job in m.Job.objects.filter(status="queued", run_after__lte=now).order_by("run_after")[:limit]:
        if not m.Job.objects.filter(id=job.id, status="queued").update(status="running", attempts=job.attempts + 1):
            continue  # another worker took it
        job.refresh_from_db()
        try:
            if job.kind == "ai_suggest":
                c = m.Conversation.objects.filter(id=job.payload.get("conversationId")).first()
                if c:
                    receptionist.suggest(c)
            job.status = "done"
        except Exception as e:
            log.exception("job %s (%s) failed", job.id, job.kind)
            job.last_error = type(e).__name__
            job.status = "failed" if job.attempts >= 3 else "queued"
            job.run_after = timezone.now() + timedelta(minutes=2 ** job.attempts)
            job.dedupe_key = "" if job.status == "failed" else job.dedupe_key
        job.save(update_fields=["status", "last_error", "run_after", "dedupe_key"])
        done += 1
    return done


def one_pass(sweep: bool) -> dict:
    out = {"outbound": messaging.process_due(), "jobs": run_jobs(), "automationRetries": automations.retry_due()}
    if sweep:
        out["automationRuns"] = automations.run_scheduled()
    return out


class Command(BaseCommand):
    help = "Process outbound messages, AI jobs and automations."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true")
        parser.add_argument("--interval", type=float, default=5.0, help="seconds between passes")
        parser.add_argument("--sweep-every", type=int, default=900, help="seconds between time-based automation sweeps")
        parser.add_argument("--healthcheck", action="store_true", help="exit 0 if a worker heartbeat is fresh, else 1 (container health check)")
        parser.add_argument("--health-every", type=int, default=300, help="seconds between health checks (alerts to ADMINS)")

    def handle(self, *args, **opts):
        if opts["healthcheck"]:
            state = ops.check_worker()
            self.stdout.write(str(state))
            raise SystemExit(0 if state["ok"] else 1)
        if opts["once"]:
            self.stdout.write(str(one_pass(sweep=True)))
            return
        last_sweep = last_health = 0.0
        self.stdout.write("worker started")
        while True:
            ops.worker_heartbeat()
            sweep = time.monotonic() - last_sweep >= opts["sweep_every"]
            if time.monotonic() - last_health >= opts["health_every"]:
                last_health = time.monotonic()
                try:
                    ops.alert_if_needed()
                except Exception:
                    log.exception("health check failed")
            try:
                stats = one_pass(sweep)
                if sweep:
                    last_sweep = time.monotonic()
                if any(stats.values()):
                    log.info("worker pass %s", stats)
            except Exception:
                log.exception("worker pass failed")
            time.sleep(opts["interval"])
