"""
Model → JSON in the exact (camelCase) shapes the frontend types describe
(src/types/index.ts and src/types/api.ts).
"""
from datetime import datetime, timezone

from .. import models as m

UNKNOWN = {"en": "Unknown", "ar": "غير معروف"}


def iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def lt(obj, field: str) -> dict:
    return {"en": getattr(obj, f"{field}_en"), "ar": getattr(obj, f"{field}_ar")}


def branch(b: m.Branch) -> dict:
    return {"id": b.id, "name": lt(b, "name"), "address": lt(b, "address"), "phone": b.phone}


def staff(s: m.Staff) -> dict:
    out = {"id": s.id, "name": lt(s, "name"), "role": s.role, "email": s.email, "phone": s.phone, "branchId": s.branch_id, "avatarHue": s.avatar_hue}
    if s.specialty:
        out["specialty"] = s.specialty
    if not s.active:
        out["active"] = False
    return out


def service(s: m.Service) -> dict:
    return {"id": s.id, "name": lt(s, "name"), "specialty": s.specialty, "durationMin": s.duration_min}


def lead(l: m.Lead) -> dict:
    out = {
        "id": l.id,
        "name": lt(l, "name"),
        "phone": l.phone,
        "gender": l.gender,
        "source": l.source,
        "serviceId": l.service_id,
        "branchId": l.branch_id,
        "stage": l.stage,
        "status": l.status,
        "priority": l.priority,
        "tags": l.tags or [],
        "assignedTo": l.assigned_to_id,
        "patientId": l.patient_id,
        "createdAt": iso(l.created_at),
        "lastContactAt": iso(l.last_contact_at),
        "followUpAt": iso(l.follow_up_at),
        "convertedAt": iso(l.converted_at),
        "stageChangedAt": iso(l.stage_changed_at),
        "serviceName": lt(l.service, "name"),
    }
    if l.email:
        out["email"] = l.email
    if l.lost_reason:
        out["lostReason"] = l.lost_reason
    return out


def patient(p: m.Patient) -> dict:
    out = {
        "id": p.id,
        "code": p.code,
        "name": lt(p, "name"),
        "phone": p.phone,
        "gender": p.gender,
        "birthDate": iso(p.birth_date),
        "city": lt(p, "city"),
        "status": p.status,
        "tags": p.tags or [],
        "source": p.source,
        "branchId": p.branch_id,
        "assignedTo": p.assigned_to_id,
        "leadId": p.lead_id,
        "createdAt": iso(p.created_at),
        "marketingOptOut": p.marketing_opt_out,
    }
    if p.email:
        out["email"] = p.email
    return out


def attendance_rate(visits: int, no_shows: int) -> float | None:
    """Attended ÷ (attended + no-shows) as a percentage; None before the first past visit."""
    return visits / (visits + no_shows) * 100 if visits + no_shows else None


def patient_list_item(p: m.Patient) -> dict:
    """Expects the stats annotations from queries.with_patient_stats()."""
    return {
        **patient(p),
        "totalVisits": p.total_visits or 0,
        "lastVisitAt": iso(p.last_visit_at),
        "nextAppointmentAt": iso(p.next_appointment_at),
        "attendanceRate": attendance_rate(p.total_visits or 0, getattr(p, "no_shows", 0) or 0),
    }


def appointment(a: m.Appointment) -> dict:
    out = {
        "id": a.id,
        "patientId": a.patient_id,
        "doctorId": a.doctor_id,
        "serviceId": a.service_id,
        "branchId": a.branch_id,
        "startAt": iso(a.start_at),
        "durationMin": a.duration_min,
        "status": a.status,
    }
    if a.notes:
        out["notes"] = a.notes
    if a.rating is not None:
        out["rating"] = a.rating
    return out


def appointment_item(a: m.Appointment) -> dict:
    return {
        **appointment(a),
        "patientName": lt(a.patient, "name") if a.patient_id else UNKNOWN,
        "doctorName": lt(a.doctor, "name"),
        "serviceName": lt(a.service, "name"),
    }



def subject(patient_obj: m.Patient | None, lead_obj: m.Lead | None) -> dict | None:
    if patient_obj is not None:
        return {"name": lt(patient_obj, "name"), "patientId": patient_obj.id, "leadId": patient_obj.lead_id}
    if lead_obj is not None:
        return {"name": lt(lead_obj, "name"), "patientId": lead_obj.patient_id, "leadId": lead_obj.id}
    return None


def activity_item(a: m.Activity) -> dict:
    return {
        "id": a.id,
        "type": a.type,
        "patientId": a.patient_id,
        "leadId": a.lead_id,
        "actorId": a.actor_id,
        "at": iso(a.at),
        "meta": a.meta or {},
        "subject": subject(a.patient, a.lead),
        "actorName": lt(a.actor, "name") if a.actor_id else None,
    }


def task(t: m.Task) -> dict:
    out = {
        "id": t.id,
        "title": t.title,
        "category": t.category,
        "patientId": t.patient_id,
        "leadId": t.lead_id,
        "assignedTo": t.assigned_to_id,
        "dueAt": iso(t.due_at),
        "priority": t.priority,
        "status": t.status,
        "createdAt": iso(t.created_at),
        "completedAt": iso(t.completed_at),
    }
    if t.title_ar:
        out["titleAr"] = t.title_ar
    return out


def task_item(t: m.Task, now: datetime) -> dict:
    return {**task(t), "subject": subject(t.patient, t.lead), "overdue": t.status == "open" and t.due_at < now}


def note(n: m.Note) -> dict:
    return {"id": n.id, "patientId": n.patient_id, "leadId": n.lead_id, "authorId": n.author_id, "body": n.body, "createdAt": iso(n.created_at)}


def message(msg: m.Message) -> dict:
    out = {
        "id": msg.id,
        "conversationId": msg.conversation_id,
        "direction": msg.direction,
        "kind": msg.kind,
        "author": msg.author,
        "body": msg.body,
        "sentAt": iso(msg.sent_at),
    }
    if msg.staff_id:
        out["staffId"] = msg.staff_id
    if msg.body_translation:
        out["bodyTranslation"] = msg.body_translation
    if msg.status:
        out["status"] = msg.status
    if msg.error:
        out["error"] = msg.error
    if msg.attachments:
        out["attachments"] = msg.attachments
    if msg.ai_assisted:
        out["aiAssisted"] = True
    return out


def document(d: m.Document) -> dict:
    return {"id": d.id, "patientId": d.patient_id, "name": d.name, "kind": d.kind, "sizeKb": d.size_kb, "uploadedAt": iso(d.uploaded_at), "uploadedBy": d.uploaded_by_id}


def conversation(c: m.Conversation) -> dict:
    return {
        "id": c.id,
        "channel": c.channel,
        "patientId": c.patient_id,
        "leadId": c.lead_id,
        "assignedTo": c.assigned_to_id,
        "state": c.state,
        "priority": c.priority,
        "unread": c.unread,
        "lastMessageAt": iso(c.last_message_at),
        "subject": c.subject,
        "language": c.language,
        "aiDraft": c.ai_draft,
        "aiDismissed": c.ai_dismissed,
        "lastInboundAt": iso(c.last_inbound_at) if c.last_inbound_at else None,
    }


def ai_suggestion(sg: m.AiSuggestion) -> dict:
    return {
        "id": sg.id,
        "conversationId": sg.conversation_id,
        "createdAt": iso(sg.created_at),
        "lang": sg.lang,
        "text": sg.text,
        "intent": sg.intent,
        "action": sg.action,
        "flags": sg.flags or [],
        "provider": sg.provider,
        "status": sg.status,
        "decidedBy": sg.decided_by_id,
        "decidedAt": iso(sg.decided_at) if sg.decided_at else None,
        "result": sg.result,
    }


def conversation_summary(c: m.Conversation, messages: list[m.Message] | None = None) -> dict:
    """`messages` (any order) lets callers avoid an extra query when they already have them."""
    msgs = messages if messages is not None else list(c.messages.all())
    real = [x for x in msgs if x.kind == "message"]
    last = max(real, key=lambda x: x.sent_at) if real else None
    contact = subject(c.patient, c.lead) or {"name": {"en": c.contact_name, "ar": c.contact_name} if c.contact_name else UNKNOWN, "patientId": None, "leadId": None}
    last_out = None
    if last:
        last_out = {"body": last.body, "direction": last.direction, "author": last.author, "kind": last.kind, "sentAt": iso(last.sent_at)}
        if last.attachments:
            last_out["attachments"] = last.attachments
    return {**conversation(c), "contact": contact, "lastMessage": last_out}


def paginated(items: list, count: int, page: int, page_size: int) -> dict:
    return {"count": count, "page": page, "pageSize": page_size, "results": items}


def automation(a, stats: dict | None = None) -> dict:
    out = {
        "id": a.id,
        "name": a.name,
        "enabled": a.enabled,
        "trigger": a.trigger,
        "conditions": a.conditions or [],
        "actions": a.actions or [],
        "createdAt": iso(a.created_at),
        "updatedAt": iso(a.updated_at),
        "createdBy": a.created_by_id,
    }
    if a.name_ar:
        out["nameAr"] = a.name_ar
    if a.description:
        out["description"] = a.description
    if stats is not None:
        out["stats"] = stats
    return out


def automation_run(r) -> dict:
    return {
        "id": r.id,
        "automationId": r.automation_id,
        "automationName": r.automation.name,
        "at": iso(r.at),
        "status": r.status,
        "leadId": r.lead_id,
        "patientId": r.patient_id,
        "appointmentId": r.appointment_id,
        "source": r.source,
        "steps": r.steps or [],
        "subject": subject(r.patient, r.lead),
    }
