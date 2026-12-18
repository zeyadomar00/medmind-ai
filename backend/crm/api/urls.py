"""
API routes. Trailing slashes are optional so the Next.js proxy (which may
strip them) and direct calls both work.
"""
from django.urls import re_path

from . import views_auth as auth
from . import views_automations as automations
from . import views_admin as admin
from . import views_analytics as analytics
from . import views_campaigns as campaigns
from . import views_core as core
from . import views_inbox as inbox
from . import views_leads as leads
from . import views_patients as patients
from . import views_schedules as schedules
from . import views_integrations as integ
from . import views_ops as ops


def r(route: str, view, name: str):
    return re_path(rf"^{route}/?$", view, name=name)


ID = r"(?P<{}>[\w-]+)"

urlpatterns = [
    # operations (health checks are public and carry no data)
    r("health", ops.health, "health"),
    r("health/ready", ops.ready, "health-ready"),
    r("app/config", ops.app_config, "app-config"),
    r("system/status", ops.system_status, "system-status"),
    r("client-errors", ops.client_errors, "client-errors"),
    # auth
    r("auth/csrf", auth.csrf, "auth-csrf"),
    r("auth/login", auth.login_view, "auth-login"),
    r("auth/logout", auth.logout_view, "auth-logout"),
    r("auth/me", auth.me, "auth-me"),
    r("auth/password/change", auth.password_change, "auth-password-change"),
    r("auth/password/reset", auth.password_reset, "auth-password-reset"),
    r("auth/password/reset/confirm", auth.password_reset_confirm, "auth-password-reset-confirm"),
    # reference & dashboard
    r("reference", core.reference, "reference"),
    r("dashboard", core.dashboard, "dashboard"),
    # leads
    r("leads", leads.leads, "leads"),
    r("leads/bulk-stage", leads.bulk_stage, "leads-bulk-stage"),
    r("leads/bulk-assign", leads.bulk_assign, "leads-bulk-assign"),
    r("leads/bulk-delete", leads.bulk_delete, "leads-bulk-delete"),
    r(f"leads/{ID.format('lead_id')}/stage", leads.lead_stage, "lead-stage"),
    r(f"leads/{ID.format('lead_id')}/detail", leads.lead_full, "lead-full"),
    r(f"leads/{ID.format('lead_id')}", leads.lead_detail, "lead"),
    # patients
    r("patients", patients.patients, "patients"),
    r("patients/tags", patients.patient_tags, "patient-tags"),
    r("patients/bulk-update", patients.patients_bulk_update, "patients-bulk-update"),
    r("patients/bulk-delete", patients.patients_bulk_delete, "patients-bulk-delete"),
    r(f"patients/{ID.format('patient_id')}/detail", patients.patient_full, "patient-full"),
    r(f"patients/{ID.format('patient_id')}/documents", patients.add_document, "patient-documents"),
    r(f"patients/{ID.format('patient_id')}", patients.patient_detail, "patient"),
    r(f"documents/{ID.format('doc_id')}", patients.delete_document, "document"),
    # appointments
    r("appointments", patients.appointments, "appointments"),
    r(f"appointments/{ID.format('appt_id')}", patients.appointment_detail, "appointment"),
    # inbox
    r("conversations", inbox.conversations, "conversations"),
    r("conversations/counts", inbox.counts, "conversation-counts"),
    r(f"conversations/{ID.format('conv_id')}/messages", inbox.send_message, "conversation-messages"),
    r(f"conversations/{ID.format('conv_id')}/read", inbox.mark_read, "conversation-read"),
    r(f"conversations/{ID.format('conv_id')}/assign", inbox.assign, "conversation-assign"),
    r(f"conversations/{ID.format('conv_id')}/resolve", inbox.resolve, "conversation-resolve"),
    r(f"conversations/{ID.format('conv_id')}/ai/draft", inbox.ai_draft, "conversation-ai-draft"),
    r(f"conversations/{ID.format('conv_id')}/ai/summary", inbox.ai_summary, "conversation-ai-summary"),
    r(f"conversations/{ID.format('conv_id')}/ai/dismiss", inbox.ai_dismiss, "conversation-ai-dismiss"),
    r(f"conversations/{ID.format('conv_id')}/ai/suggest", integ.ai_suggest, "conversation-ai-suggest"),
    r(f"conversations/{ID.format('conv_id')}/ai/suggestions", integ.ai_suggestions, "conversation-ai-suggestions"),
    r(f"conversations/{ID.format('conv_id')}/ai/analyze", integ.ai_analyze, "conversation-ai-analyze"),
    r(f"conversations/{ID.format('conv_id')}", inbox.conversation, "conversation"),
    r(f"ai-suggestions/{ID.format('sg_id')}/approve", integ.ai_suggestion_approve, "ai-suggestion-approve"),
    r(f"ai-suggestions/{ID.format('sg_id')}/reject", integ.ai_suggestion_reject, "ai-suggestion-reject"),
    r(f"messages/{ID.format('message_id')}/retry", integ.retry_message, "message-retry"),
    r(f"media/{ID.format('message_id')}/(?P<index>[0-9])", integ.media, "message-media"),
    r("ai/analyst/ask", integ.analyst_ask, "analyst-ask"),
    # integrations (staff)
    r("integrations", integ.integration_status, "integrations"),
    r("integrations/whatsapp/templates", integ.whatsapp_templates, "whatsapp-templates"),
    r(f"integrations/{ID.format('channel')}/check", integ.integration_check, "integration-check"),
    # public: provider webhooks and the website chat widget (no session; signatures / tokens + rate limits)
    r("webhooks/whatsapp", integ.whatsapp_webhook, "webhook-whatsapp"),
    r("webhooks/meta", integ.meta_webhook, "webhook-meta"),
    r("webhooks/twilio/sms", integ.twilio_sms_webhook, "webhook-twilio-sms"),
    r("webhooks/twilio/status", integ.twilio_status_webhook, "webhook-twilio-status"),
    r("webchat/start", integ.webchat_start, "webchat-start"),
    re_path(r"^webchat/widget\.js$", integ.webchat_widget, name="webchat-widget"),
    r("webchat/messages", integ.webchat_messages, "webchat-messages"),
    r("reply-templates", inbox.reply_templates, "reply-templates"),
    # automations
    r("automations", automations.automations, "automations"),
    r("automations/preview", automations.preview, "automation-preview"),
    r("automations/runs", automations.runs, "automation-runs"),
    r(f"automations/{ID.format('automation_id')}/run", automations.run_now, "automation-run"),
    r(f"automations/{ID.format('automation_id')}", automations.automation, "automation"),
    # campaigns
    r("campaigns", campaigns.campaigns, "campaigns"),
    r("campaigns/audience-preview", campaigns.audience_preview, "campaign-audience-preview"),
    r(f"campaigns/{ID.format('campaign_id')}/send", campaigns.send, "campaign-send"),
    r(f"campaigns/{ID.format('campaign_id')}/recipients", campaigns.recipients, "campaign-recipients"),
    r(f"campaigns/{ID.format('campaign_id')}", campaigns.campaign, "campaign"),
    # analytics & clinic settings
    r("analytics/dataset", analytics.dataset, "analytics-dataset"),
    r("settings", analytics.clinic_settings_view, "clinic-settings"),
    # team & clinic setup
    # doctor scheduling
    r(f"doctors/{ID.format('doctor_id')}/schedule", schedules.schedule, "doctor-schedule"),
    r(f"doctors/{ID.format('doctor_id')}/time-off", schedules.time_off, "doctor-time-off"),
    r(f"doctors/{ID.format('doctor_id')}/availability", schedules.availability, "doctor-availability"),
    r(f"time-off/{ID.format('time_off_id')}", schedules.time_off_detail, "time-off"),
    # audit trail
    r("audit-log", admin.audit_log, "audit-log"),
    r("staff", admin.staff_list, "staff"),
    r(f"staff/{ID.format('staff_id')}/invite", admin.staff_invite, "staff-invite"),
    r(f"staff/{ID.format('staff_id')}", admin.staff_detail, "staff-detail"),
    r("branches", admin.branches, "branches"),
    r(f"branches/{ID.format('branch_id')}", admin.branch_detail, "branch-detail"),
    r("services", admin.services, "services"),
    r(f"services/{ID.format('service_id')}", admin.service_detail, "service-detail"),
    # tasks, notes, global
    r("tasks", core.tasks, "tasks"),
    r("tasks/query", core.task_query, "task-query"),
    r("tasks/counts", core.task_counts, "task-counts"),
    r("tasks/bulk", core.task_bulk, "task-bulk"),
    r(f"tasks/{ID.format('task_id')}", core.task_detail, "task"),
    r("notes", core.notes, "notes"),
    r("search", core.search, "search"),
    r("notifications", core.notifications, "notifications"),
    r("nav-counts", core.nav_counts, "nav-counts"),
    r("demo/reset", core.demo_reset, "demo-reset"),
]
