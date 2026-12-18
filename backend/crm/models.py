"""
CRM domain models.

IDs are short strings with a type prefix (e.g. "ld_…", "pt_…") so they match
the frontend contract and the demo dataset 1:1. Bilingual names are stored as
<field>_en / <field>_ar and exposed as {"en", "ar"} by the API.
"""
import secrets

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from .text import normalize


def make_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(5)}"


class PrefixedModel(models.Model):
    id_prefix = "x"
    id = models.CharField(primary_key=True, max_length=32, editable=False)

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        if not self.id:
            self.id = make_id(self.id_prefix)
        super().save(*args, **kwargs)


class Choices:
    SOURCES = [(s, s) for s in ["whatsapp", "instagram", "facebook", "website", "google", "referral", "walk_in"]]
    STAGES = [(s, s) for s in ["new", "contacted", "qualified", "booking_requested", "booked", "converted"]]
    PRIORITIES = [(s, s) for s in ["low", "medium", "high", "urgent"]]
    GENDERS = [("male", "male"), ("female", "female")]
    ROLES = [(s, s) for s in ["owner", "manager", "receptionist", "doctor", "coordinator"]]
    SPECIALTIES = [(s, s) for s in ["dentistry", "dermatology", "orthopedics", "general"]]
    LOST_REASONS = [(s, s) for s in ["availability", "no_response", "competitor", "timing", "not_interested"]]
    PATIENT_STATUSES = [(s, s) for s in ["new", "active", "inactive", "vip"]]
    APPT_STATUSES = [(s, s) for s in ["requested", "pending", "confirmed", "arrived", "in_progress", "completed", "cancelled", "no_show"]]
    CHANNELS = [(s, s) for s in ["whatsapp", "instagram", "messenger", "website", "sms", "email"]]
    CONV_STATES = [(s, s) for s in ["ai_pending", "waiting_patient", "waiting_staff", "resolved"]]
    TASK_CATEGORIES = [(s, s) for s in ["call", "follow_up", "confirm_appointment", "reply_lead", "post_visit"]]
    DOC_KINDS = [(s, s) for s in ["xray", "lab", "prescription", "report", "consent"]]
    ACTIVITY_TYPES = [
        (s, s)
        for s in [
            "lead_created", "stage_changed", "conversation_started", "message_received", "appointment_booked",
            "appointment_completed", "appointment_cancelled", "task_created", "task_completed", "feedback_received",
            "note_added", "patient_created", "assigned",
        ]
    ]


class Branch(PrefixedModel):
    id_prefix = "br"
    name_en = models.CharField(max_length=120)
    name_ar = models.CharField(max_length=120)
    address_en = models.CharField(max_length=255, blank=True)
    address_ar = models.CharField(max_length=255, blank=True)
    phone = models.CharField(max_length=32, blank=True)

    class Meta:
        verbose_name_plural = "branches"

    def __str__(self):
        return self.name_en


class Staff(PrefixedModel):
    id_prefix = "st"
    user = models.OneToOneField(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="staff")
    name_en = models.CharField(max_length=120)
    name_ar = models.CharField(max_length=120)
    role = models.CharField(max_length=20, choices=Choices.ROLES)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=32, blank=True)
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="staff")
    avatar_hue = models.PositiveSmallIntegerField(default=200)
    specialty = models.CharField(max_length=20, choices=Choices.SPECIALTIES, blank=True)
    active = models.BooleanField(default=True)  # deactivated staff keep their history but can't sign in

    class Meta:
        verbose_name_plural = "staff"
        constraints = [
            # One login per e-mail (case-insensitive); staff without e-mail are allowed
            models.UniqueConstraint(Lower("email"), condition=~Q(email=""), name="uniq_staff_email_ci"),
        ]

    def __str__(self):
        return f"{self.name_en} ({self.role})"

    @property
    def sees_all_branches(self) -> bool:
        return self.role in ("owner", "manager")


class Service(PrefixedModel):
    id_prefix = "sv"
    name_en = models.CharField(max_length=120)
    name_ar = models.CharField(max_length=120)
    specialty = models.CharField(max_length=20, choices=Choices.SPECIALTIES)
    duration_min = models.PositiveSmallIntegerField()

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(duration_min__gte=5, duration_min__lte=480), name="service_duration_range")]

    def __str__(self):
        return self.name_en


class SearchableMixin(models.Model):
    """Keeps a normalized text column so Arabic/English/phone search works in SQL."""

    search_text = models.TextField(blank=True, default="", editable=False)

    class Meta:
        abstract = True

    def search_fields(self) -> list[str]:
        return []

    def save(self, *args, **kwargs):
        self.search_text = " ".join(normalize(f) for f in self.search_fields() if f)
        super().save(*args, **kwargs)


class Lead(SearchableMixin, PrefixedModel):
    id_prefix = "ld"
    name_en = models.CharField(max_length=120)
    name_ar = models.CharField(max_length=120)
    phone = models.CharField(max_length=32)
    email = models.EmailField(blank=True)
    gender = models.CharField(max_length=10, choices=Choices.GENDERS)
    source = models.CharField(max_length=20, choices=Choices.SOURCES)
    service = models.ForeignKey(Service, on_delete=models.PROTECT, related_name="leads")
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="leads")
    stage = models.CharField(max_length=24, choices=Choices.STAGES, default="new")
    status = models.CharField(max_length=10, choices=[("open", "open"), ("lost", "lost")], default="open")
    lost_reason = models.CharField(max_length=20, choices=Choices.LOST_REASONS, blank=True)
    priority = models.CharField(max_length=10, choices=Choices.PRIORITIES, default="medium")
    tags = models.JSONField(default=list, blank=True)
    assigned_to = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="leads")
    patient = models.ForeignKey("Patient", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField()
    last_contact_at = models.DateTimeField(null=True, blank=True)
    follow_up_at = models.DateTimeField(null=True, blank=True)
    converted_at = models.DateTimeField(null=True, blank=True)
    stage_changed_at = models.DateTimeField()

    class Meta:
        indexes = [models.Index(fields=["branch", "status", "stage"]), models.Index(fields=["created_at"])]

    def search_fields(self):
        return [self.name_en, self.name_ar, self.phone, self.email]

    def __str__(self):
        return self.name_en


class Patient(SearchableMixin, PrefixedModel):
    id_prefix = "pt"
    code = models.CharField(max_length=20, unique=True)
    name_en = models.CharField(max_length=120)
    name_ar = models.CharField(max_length=120)
    phone = models.CharField(max_length=32)
    email = models.EmailField(blank=True)
    gender = models.CharField(max_length=10, choices=Choices.GENDERS)
    birth_date = models.DateTimeField()
    city_en = models.CharField(max_length=80, default="Cairo")
    city_ar = models.CharField(max_length=80, default="القاهرة")
    status = models.CharField(max_length=10, choices=Choices.PATIENT_STATUSES, default="new")
    tags = models.JSONField(default=list, blank=True)
    source = models.CharField(max_length=20, choices=Choices.SOURCES)
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="patients")
    assigned_to = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="patients")
    lead = models.ForeignKey(Lead, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField()
    # Direct marketing (campaigns) needs consent; the patient can withdraw it at any time (Egypt PDPL).
    marketing_opt_out = models.BooleanField(default=False)
    marketing_opt_out_at = models.DateTimeField(null=True, blank=True)

    def search_fields(self):
        return [self.name_en, self.name_ar, self.phone, self.email, self.code]

    def __str__(self):
        return f"{self.code} {self.name_en}"


class Appointment(PrefixedModel):
    id_prefix = "ap"
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="appointments")
    doctor = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="appointments")
    service = models.ForeignKey(Service, on_delete=models.PROTECT, related_name="appointments")
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="appointments")
    start_at = models.DateTimeField()
    duration_min = models.PositiveSmallIntegerField()
    status = models.CharField(max_length=12, choices=Choices.APPT_STATUSES, default="pending")
    notes = models.TextField(blank=True)
    # Post-visit patient feedback, 1–5 stars (completed visits only; null = not rated)
    rating = models.PositiveSmallIntegerField(null=True, blank=True, validators=[MinValueValidator(1), MaxValueValidator(5)])

    class Meta:
        indexes = [models.Index(fields=["doctor", "start_at"]), models.Index(fields=["branch", "start_at"]), models.Index(fields=["patient", "start_at"])]
        constraints = [
            models.CheckConstraint(condition=Q(rating__isnull=True) | Q(rating__gte=1, rating__lte=5), name="appointment_rating_1_5"),
            models.CheckConstraint(condition=Q(duration_min__gte=5, duration_min__lte=480), name="appointment_duration_range"),
        ]



class Conversation(PrefixedModel):
    id_prefix = "cv"
    channel = models.CharField(max_length=12, choices=Choices.CHANNELS)
    patient = models.ForeignKey(Patient, null=True, blank=True, on_delete=models.SET_NULL, related_name="conversations")
    lead = models.ForeignKey(Lead, null=True, blank=True, on_delete=models.SET_NULL, related_name="conversations")
    assigned_to = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="conversations")
    state = models.CharField(max_length=16, choices=Choices.CONV_STATES)
    priority = models.CharField(max_length=10, choices=Choices.PRIORITIES, default="medium")
    unread = models.PositiveIntegerField(default=0)
    last_message_at = models.DateTimeField()
    subject = models.CharField(max_length=160, blank=True)
    language = models.CharField(max_length=2, choices=[("en", "en"), ("ar", "ar")], default="ar")
    ai_draft = models.JSONField(null=True, blank=True)  # {"en": …, "ar": …} awaiting staff approval
    ai_dismissed = models.PositiveIntegerField(default=0)  # AI drafts staff discarded (AI analytics)
    # Real channels: provider-side contact id (WhatsApp wa_id, Messenger PSID, IG id, phone, e-mail, web-chat visitor)
    external_contact = models.CharField(max_length=128, blank=True, default="")
    contact_name = models.CharField(max_length=120, blank=True, default="")
    # Branch for conversations not yet linked to a lead/patient (keeps branch isolation for unknown contacts)
    branch = models.ForeignKey("Branch", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    last_inbound_at = models.DateTimeField(null=True, blank=True)  # starts the 24-hour customer-service window

    class Meta:
        indexes = [models.Index(fields=["channel", "external_contact"])]


class Message(PrefixedModel):
    id_prefix = "msg"
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="messages")
    direction = models.CharField(max_length=3, choices=[("in", "in"), ("out", "out")])
    kind = models.CharField(max_length=8, choices=[("message", "message"), ("note", "note")])
    author = models.CharField(max_length=8, choices=[("contact", "contact"), ("staff", "staff"), ("ai", "ai")])
    staff = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="messages")
    body = models.TextField(blank=True)
    body_translation = models.TextField(blank=True)
    sent_at = models.DateTimeField()
    status = models.CharField(max_length=10, blank=True)
    attachments = models.JSONField(default=list, blank=True)
    ai_assisted = models.BooleanField(default=False)
    external_id = models.CharField(max_length=128, blank=True, default="")  # provider message id (wamid, mid, SMS sid)
    error = models.CharField(max_length=200, blank=True, default="")  # delivery error code, never message content
    approved_by = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")  # who approved an AI-written reply

    class Meta:
        ordering = ["sent_at"]
        constraints = [models.UniqueConstraint(fields=["external_id"], condition=~Q(external_id=""), name="uniq_message_external_id")]


class Task(PrefixedModel):
    id_prefix = "tk"
    title = models.CharField(max_length=200)
    title_ar = models.CharField(max_length=200, blank=True)
    category = models.CharField(max_length=24, choices=Choices.TASK_CATEGORIES)
    patient = models.ForeignKey(Patient, null=True, blank=True, on_delete=models.SET_NULL, related_name="tasks")
    lead = models.ForeignKey(Lead, null=True, blank=True, on_delete=models.SET_NULL, related_name="tasks")
    assigned_to = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="tasks")
    due_at = models.DateTimeField()
    priority = models.CharField(max_length=10, choices=Choices.PRIORITIES, default="medium")
    status = models.CharField(max_length=6, choices=[("open", "open"), ("done", "done")], default="open")
    created_at = models.DateTimeField()
    completed_at = models.DateTimeField(null=True, blank=True)


class Note(PrefixedModel):
    id_prefix = "nt"
    patient = models.ForeignKey(Patient, null=True, blank=True, on_delete=models.SET_NULL, related_name="notes")
    lead = models.ForeignKey(Lead, null=True, blank=True, on_delete=models.SET_NULL, related_name="notes")
    author = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="notes")
    body = models.TextField()
    created_at = models.DateTimeField()


class Activity(PrefixedModel):
    id_prefix = "ac"
    type = models.CharField(max_length=24, choices=Choices.ACTIVITY_TYPES)
    patient = models.ForeignKey(Patient, null=True, blank=True, on_delete=models.SET_NULL, related_name="activities")
    lead = models.ForeignKey(Lead, null=True, blank=True, on_delete=models.SET_NULL, related_name="activities")
    actor = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="activities")
    at = models.DateTimeField()
    meta = models.JSONField(default=dict, blank=True)

    class Meta:
        verbose_name_plural = "activities"
        ordering = ["-at"]
        indexes = [models.Index(fields=["-at"])]


class Document(PrefixedModel):
    id_prefix = "doc"
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="documents")
    name = models.CharField(max_length=200)
    kind = models.CharField(max_length=16, choices=Choices.DOC_KINDS)
    size_kb = models.PositiveIntegerField()
    uploaded_at = models.DateTimeField()
    uploaded_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="documents")


class Automation(PrefixedModel):
    """Trigger → Conditions → Actions. Stored as JSON so the builder can evolve without migrations."""

    id_prefix = "au"
    name = models.CharField(max_length=160)
    name_ar = models.CharField(max_length=160, blank=True)
    description = models.JSONField(null=True, blank=True)  # {"en", "ar"}
    enabled = models.BooleanField(default=True)
    trigger = models.JSONField()  # {"type": "...", ...params}
    conditions = models.JSONField(default=list, blank=True)
    actions = models.JSONField(default=list)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()
    created_by = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    def __str__(self):
        return self.name


class AutomationRun(PrefixedModel):
    id_prefix = "ar"
    automation = models.ForeignKey(Automation, on_delete=models.CASCADE, related_name="runs")
    at = models.DateTimeField()
    status = models.CharField(max_length=10, choices=[(s, s) for s in ["success", "partial", "failed", "skipped"]])
    lead = models.ForeignKey(Lead, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    patient = models.ForeignKey(Patient, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    appointment = models.ForeignKey(Appointment, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    source = models.CharField(max_length=10, choices=[(s, s) for s in ["event", "manual", "schedule"]])
    steps = models.JSONField(default=list)
    # Duplicate-execution guard: "<automation>:<subject>" — one run per subject per automation
    dedupe_key = models.CharField(max_length=160, blank=True, default="")
    attempts = models.PositiveSmallIntegerField(default=1)
    next_retry_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-at"]
        indexes = [models.Index(fields=["automation", "-at"]), models.Index(fields=["next_retry_at"])]
        constraints = [models.UniqueConstraint(fields=["dedupe_key"], condition=~Q(dedupe_key=""), name="uniq_automation_run_dedupe")]


class Campaign(PrefixedModel):
    """WhatsApp / SMS / email campaign. Sending is simulated until a gateway is connected."""

    id_prefix = "cp"
    name = models.CharField(max_length=160)
    name_ar = models.CharField(max_length=160, blank=True)
    channel = models.CharField(max_length=10, choices=[(s, s) for s in ["whatsapp", "sms", "email"]])
    status = models.CharField(max_length=10, choices=[(s, s) for s in ["draft", "scheduled", "completed"]], default="draft")
    audience = models.JSONField(default=dict)
    extra_patient_ids = models.JSONField(default=list, blank=True)  # added by automations
    message = models.JSONField(default=dict)  # {"en", "ar"}
    subject = models.JSONField(null=True, blank=True)
    scheduled_at = models.DateTimeField(null=True, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    recipient_ids = models.JSONField(default=list, blank=True)  # snapshot at send time
    created_at = models.DateTimeField()
    created_by = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    def __str__(self):
        return self.name


class ClinicSettings(models.Model):
    """Singleton (pk=1) for clinic-wide setup entered by the owner (AI receptionist, hours, CRM rules…)."""

    receptionist = models.JSONField(null=True, blank=True)
    config = models.JSONField(default=dict, blank=True)  # profile, hours, booking, crm, pipeline, notifications, ai  # AI receptionist setup (see ReceptionistConfig in src/types)

    class Meta:
        verbose_name_plural = "clinic settings"

    @classmethod
    def load(cls) -> "ClinicSettings":
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj


# ── Doctor scheduling ────────────────────────────────────────────────────


class DoctorSchedule(PrefixedModel):
    """
    One weekly working block per doctor and weekday, at one branch.
    Weekday uses the frontend convention: 0 = Sunday … 6 = Saturday.
    A doctor with no rows at all falls back to clinic opening hours (legacy behaviour);
    once any row exists, days without a row are days off.
    """

    id_prefix = "ds"
    doctor = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="schedules", limit_choices_to={"role": "doctor"})
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="doctor_schedules")
    weekday = models.PositiveSmallIntegerField(validators=[MaxValueValidator(6)])
    start_time = models.TimeField()
    end_time = models.TimeField()
    break_start = models.TimeField(null=True, blank=True)
    break_end = models.TimeField(null=True, blank=True)

    class Meta:
        ordering = ["doctor", "weekday"]
        constraints = [
            models.UniqueConstraint(fields=["doctor", "weekday"], name="uniq_doctor_weekday"),
            models.CheckConstraint(condition=Q(weekday__lte=6), name="schedule_weekday_0_6"),
            models.CheckConstraint(condition=Q(end_time__gt=models.F("start_time")), name="schedule_end_after_start"),
            models.CheckConstraint(
                condition=(Q(break_start__isnull=True) & Q(break_end__isnull=True))
                | (Q(break_start__isnull=False) & Q(break_end__gt=models.F("break_start"))),
                name="schedule_break_valid",
            ),
        ]


class DoctorTimeOff(PrefixedModel):
    """Vacation, sick leave or any absence; no bookings may overlap it."""

    id_prefix = "to"
    KINDS = [(k, k) for k in ["vacation", "sick", "training", "other"]]
    doctor = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="time_off", limit_choices_to={"role": "doctor"})
    start_at = models.DateTimeField()
    end_at = models.DateTimeField()
    kind = models.CharField(max_length=12, choices=KINDS, default="vacation")
    reason = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField()
    created_by = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["start_at"]
        indexes = [models.Index(fields=["doctor", "start_at"])]
        constraints = [models.CheckConstraint(condition=Q(end_at__gt=models.F("start_at")), name="timeoff_end_after_start")]


# ── Audit trail ──────────────────────────────────────────────────────────


class AuditLog(PrefixedModel):
    """
    Append-only security/compliance trail: sign-ins, permission-relevant changes,
    deletions, and reads of full patient records. Never edited or deleted by the app.
    """

    id_prefix = "al"
    at = models.DateTimeField(db_index=True)
    actor = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    actor_email = models.CharField(max_length=254, blank=True)  # kept for failed logins / deleted staff
    action = models.CharField(max_length=40)
    object_type = models.CharField(max_length=40, blank=True)
    object_id = models.CharField(max_length=32, blank=True)
    branch_id = models.CharField(max_length=32, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=200, blank=True)
    meta = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ["-at"]
        indexes = [models.Index(fields=["action", "-at"]), models.Index(fields=["actor_email", "-at"]), models.Index(fields=["object_type", "object_id"])]



# ---------------------------------------------------------------------------
# Prompt 03 — integrations, AI and background work
# ---------------------------------------------------------------------------


class OutboundMessage(PrefixedModel):
    """Delivery queue for every message that leaves the clinic (inbox, AI-approved replies, automations).

    Holds no credentials. `payload` keeps only what the provider needs (text or template name + params).
    """

    id_prefix = "ob"
    STATUSES = [(s, s) for s in ["queued", "sending", "sent", "failed", "simulated"]]
    channel = models.CharField(max_length=12, choices=Choices.CHANNELS)
    to = models.CharField(max_length=128)
    payload = models.JSONField(default=dict)
    message = models.ForeignKey(Message, null=True, blank=True, on_delete=models.SET_NULL, related_name="outbound")
    source = models.CharField(max_length=12, choices=[(s, s) for s in ["inbox", "ai", "automation", "campaign"]])
    status = models.CharField(max_length=10, choices=STATUSES, default="queued")
    attempts = models.PositiveSmallIntegerField(default=0)
    max_attempts = models.PositiveSmallIntegerField(default=5)
    next_attempt_at = models.DateTimeField(null=True, blank=True)
    provider_id = models.CharField(max_length=128, blank=True, default="")
    last_error = models.CharField(max_length=200, blank=True, default="")
    idempotency_key = models.CharField(max_length=160, unique=True)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()

    class Meta:
        indexes = [models.Index(fields=["status", "next_attempt_at"]), models.Index(fields=["provider_id"])]


class WebhookEvent(PrefixedModel):
    """One row per provider event we accepted — the de-duplication log for webhook retries.

    Stores ids and outcome only, never the payload (it contains patient messages)."""

    id_prefix = "wh"
    provider = models.CharField(max_length=16)
    event_key = models.CharField(max_length=200)
    kind = models.CharField(max_length=24)
    status = models.CharField(max_length=10, choices=[(s, s) for s in ["processed", "ignored", "failed"]])
    error = models.CharField(max_length=200, blank=True, default="")
    received_at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["provider", "event_key"], name="uniq_webhook_event")]
        indexes = [models.Index(fields=["-received_at"])]


class AiSuggestion(PrefixedModel):
    """AI-written reply (and optional booking action) waiting for a staff decision. Nothing is sent before approval."""

    id_prefix = "sg"
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="suggestions")
    created_at = models.DateTimeField()
    lang = models.CharField(max_length=2, default="ar")
    text = models.TextField()
    intent = models.CharField(max_length=24, blank=True, default="")
    action = models.JSONField(null=True, blank=True)  # validated server-side: {"type": "book", "slot": {...}} etc.
    flags = models.JSONField(default=list, blank=True)  # e.g. ["medical_question", "complaint"]
    provider = models.CharField(max_length=12, default="rules")
    status = models.CharField(max_length=10, choices=[(s, s) for s in ["pending", "approved", "rejected", "superseded"]], default="pending")
    decided_by = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    decided_at = models.DateTimeField(null=True, blank=True)
    result = models.JSONField(null=True, blank=True)  # what approval did (message id, appointment id …)

    class Meta:
        indexes = [models.Index(fields=["conversation", "status"])]


class AiRequestLog(PrefixedModel):
    """Metadata of each model call — for cost, latency and failure monitoring. No prompts or answers are stored."""

    id_prefix = "ai"
    at = models.DateTimeField(db_index=True)
    feature = models.CharField(max_length=16)  # receptionist | analyst | assistant
    provider = models.CharField(max_length=12)
    model = models.CharField(max_length=40, blank=True, default="")
    status = models.CharField(max_length=10)  # ok | error | refused | fallback | rejected
    latency_ms = models.PositiveIntegerField(default=0)
    input_tokens = models.PositiveIntegerField(default=0)
    output_tokens = models.PositiveIntegerField(default=0)
    error = models.CharField(max_length=120, blank=True, default="")
    staff = models.ForeignKey(Staff, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    object_id = models.CharField(max_length=32, blank=True, default="")


class Job(PrefixedModel):
    """Small persistent work queue run by `manage.py run_worker` (no extra infrastructure needed)."""

    id_prefix = "jb"
    kind = models.CharField(max_length=24)  # ai_suggest
    payload = models.JSONField(default=dict)
    status = models.CharField(max_length=10, choices=[(s, s) for s in ["queued", "running", "done", "failed"]], default="queued")
    attempts = models.PositiveSmallIntegerField(default=0)
    run_after = models.DateTimeField()
    last_error = models.CharField(max_length=200, blank=True, default="")
    dedupe_key = models.CharField(max_length=160, blank=True, default="")
    created_at = models.DateTimeField()

    class Meta:
        indexes = [models.Index(fields=["status", "run_after"])]
        constraints = [models.UniqueConstraint(fields=["dedupe_key"], condition=Q(status="queued") & ~Q(dedupe_key=""), name="uniq_queued_job")]
