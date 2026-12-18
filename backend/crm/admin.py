from django.contrib import admin

from . import models as m


@admin.register(m.Branch)
class BranchAdmin(admin.ModelAdmin):
    list_display = ("id", "name_en", "name_ar", "phone")


@admin.register(m.Staff)
class StaffAdmin(admin.ModelAdmin):
    list_display = ("id", "name_en", "role", "branch", "specialty", "user")
    list_filter = ("role", "branch")
    search_fields = ("name_en", "name_ar", "email")


@admin.register(m.Service)
class ServiceAdmin(admin.ModelAdmin):
    list_display = ("id", "name_en", "specialty", "duration_min")
    list_filter = ("specialty",)


@admin.register(m.Lead)
class LeadAdmin(admin.ModelAdmin):
    list_display = ("id", "name_en", "phone", "source", "stage", "status", "branch", "assigned_to", "created_at")
    list_filter = ("status", "stage", "source", "branch")
    search_fields = ("name_en", "name_ar", "phone", "email")
    raw_id_fields = ("patient", "assigned_to")


@admin.register(m.Patient)
class PatientAdmin(admin.ModelAdmin):
    list_display = ("code", "name_en", "phone", "status", "branch", "assigned_to", "created_at")
    list_filter = ("status", "source", "branch")
    search_fields = ("code", "name_en", "name_ar", "phone", "email")
    raw_id_fields = ("lead", "assigned_to")


@admin.register(m.Appointment)
class AppointmentAdmin(admin.ModelAdmin):
    list_display = ("id", "patient", "doctor", "service", "start_at", "status", "rating")
    list_filter = ("status", "branch", "doctor")
    date_hierarchy = "start_at"
    raw_id_fields = ("patient",)



class MessageInline(admin.TabularInline):
    model = m.Message
    extra = 0
    fields = ("sent_at", "direction", "kind", "body", "ai_assisted")


@admin.register(m.Conversation)
class ConversationAdmin(admin.ModelAdmin):
    list_display = ("id", "channel", "patient", "lead", "state", "assigned_to", "last_message_at")
    list_filter = ("state", "channel")
    raw_id_fields = ("patient", "lead")
    inlines = [MessageInline]


@admin.register(m.Task)
class TaskAdmin(admin.ModelAdmin):
    list_display = ("id", "title", "category", "assigned_to", "due_at", "status")
    list_filter = ("status", "category")
    raw_id_fields = ("patient", "lead")


@admin.register(m.Note)
class NoteAdmin(admin.ModelAdmin):
    list_display = ("id", "author", "created_at", "body")
    raw_id_fields = ("patient", "lead")


@admin.register(m.Activity)
class ActivityAdmin(admin.ModelAdmin):
    list_display = ("id", "type", "at", "patient", "lead", "actor")
    list_filter = ("type",)
    raw_id_fields = ("patient", "lead")


@admin.register(m.Document)
class DocumentAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "kind", "patient", "uploaded_at")
    raw_id_fields = ("patient",)


@admin.register(m.Automation)
class AutomationAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "enabled", "updated_at")
    list_filter = ("enabled",)


@admin.register(m.AutomationRun)
class AutomationRunAdmin(admin.ModelAdmin):
    list_display = ("id", "automation", "at", "status", "source")
    list_filter = ("status", "source", "automation")
    raw_id_fields = ("lead", "patient", "appointment")


@admin.register(m.Campaign)
class CampaignAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "channel", "status", "scheduled_at", "sent_at")
    list_filter = ("channel", "status")
