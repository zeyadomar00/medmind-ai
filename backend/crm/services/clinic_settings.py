"""
Clinic-wide settings (mirrors src/lib/clinic-settings.ts — same defaults).

Stored as one JSON document on ClinicSettings.config so new options don't
need migrations. Only the parts the server enforces are read here: working
hours and minimum booking notice (appointments), and lead auto-assignment /
default follow-up (lead creation).
"""
from .. import models as m

DEFAULT_HOURS = [{"weekday": wd, "open": True, "from": 14 if wd == 5 else 10, "to": 22} for wd in range(7)]  # 0 = Sunday
DEFAULTS = {
    "profile": None,
    "hours": DEFAULT_HOURS,
    "booking": {"slotMinutes": 30, "minNoticeHours": 0, "bufferMinutes": 0},
    "crm": {"autoAssign": "none", "followUpHours": 0},
    "pipeline": {"staleDays": 5},
    "notifications": {},
    "ai": {"inboxDrafts": True},
}
SECTIONS = tuple(DEFAULTS)


def raw() -> dict:
    return m.ClinicSettings.load().config or {}


def resolved() -> dict:
    cfg = raw()
    out = {}
    for key, default in DEFAULTS.items():
        val = cfg.get(key)
        if key == "hours":
            by_day = {h.get("weekday"): h for h in (val or []) if isinstance(h, dict)}
            out[key] = [by_day.get(d["weekday"], d) for d in DEFAULT_HOURS]
        elif isinstance(default, dict):
            out[key] = {**default, **(val or {})}
        else:
            out[key] = val if val is not None else default
    return out


def hours_for(local_dt) -> dict:
    """Working hours for a local datetime (Python weekday: Monday = 0 → JS weekday)."""
    js_weekday = (local_dt.weekday() + 1) % 7
    return next(h for h in resolved()["hours"] if h["weekday"] == js_weekday)


def validate(section: str, value):
    """Shape/range checks for PATCH /settings/. Returns the cleaned value."""
    from ..api.errors import ApiError

    if value is None:
        return None
    if section == "profile":
        if not isinstance(value, dict):
            raise ApiError("invalid", "profile must be an object")
        clean = {k: value.get(k) for k in ("name", "phone", "email", "website", "address")}
        for k in ("name", "address"):
            v = clean.get(k) or {}
            clean[k] = {"en": str(v.get("en", ""))[:200], "ar": str(v.get("ar", ""))[:200]}
        for k in ("phone", "email", "website"):
            clean[k] = str(clean.get(k) or "")[:200]
        return clean
    if section == "hours":
        if not isinstance(value, list) or len(value) > 7:
            raise ApiError("invalid", "hours must be a list of up to 7 days")
        out = []
        for h in value:
            try:
                wd, op, fr, to = int(h["weekday"]), bool(h["open"]), int(h["from"]), int(h["to"])
            except (KeyError, TypeError, ValueError):
                raise ApiError("invalid", "Each day needs weekday, open, from and to")
            if not (0 <= wd <= 6 and 0 <= fr <= 23 and 1 <= to <= 24) or (op and to <= fr):
                raise ApiError("invalid_hours", "Closing time must be after opening time")
            out.append({"weekday": wd, "open": op, "from": fr, "to": to})
        return out
    if section == "booking":
        try:
            slot = int(value.get("slotMinutes", 30))
            notice = int(value.get("minNoticeHours", 0))
            buffer = int(value.get("bufferMinutes", 0))
        except (TypeError, ValueError, AttributeError):
            raise ApiError("invalid", "booking values must be whole numbers")
        if slot not in (15, 30, 60) or not 0 <= notice <= 168 or not 0 <= buffer <= 120:
            raise ApiError("invalid", "slotMinutes must be 15/30/60, minNoticeHours 0–168, bufferMinutes 0–120")
        return {"slotMinutes": slot, "minNoticeHours": notice, "bufferMinutes": buffer}
    if section == "crm":
        mode = value.get("autoAssign", "none")
        hours = int(value.get("followUpHours", 0))
        if mode not in ("none", "round_robin") or not 0 <= hours <= 720:
            raise ApiError("invalid", "autoAssign must be none/round_robin and followUpHours 0–720")
        return {"autoAssign": mode, "followUpHours": hours}
    if section == "pipeline":
        days = int(value.get("staleDays", 5))
        if not 1 <= days <= 90:
            raise ApiError("invalid", "staleDays must be 1–90")
        return {"staleDays": days}
    if section == "notifications":
        kinds = {"new_lead", "overdue_task", "unassigned_conversation", "appointment_soon", "ai_draft"}
        if not isinstance(value, dict) or set(value) - kinds:
            raise ApiError("invalid", "Unknown notification kind")
        return {k: bool(v) for k, v in value.items()}
    if section == "ai":
        return {"inboxDrafts": bool(value.get("inboxDrafts", True))}
    raise ApiError("invalid", f"Unknown settings section: {section}")


def round_robin_owner(branch_id: str):
    """Front-desk member of the branch with the fewest open leads (active staff only)."""
    from django.db.models import Count, Q

    team = (
        m.Staff.objects.filter(branch_id=branch_id, role__in=("receptionist", "coordinator"), active=True)
        .annotate(open_leads=Count("leads", filter=Q(leads__status="open")))
        .order_by("open_leads", "id")
    )
    return team.first()
