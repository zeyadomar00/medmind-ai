/**
 * The built-in example automations (from the product brief) and a believable
 * execution history built from the demo data — no extra records are invented:
 * every run points at a real lead, patient, appointment or task.
 */
import type { Appointment, Automation, AutomationRun, Lead, Patient, Staff, Task } from "@/types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function seedAutomations(opts: { now: number; leads: Lead[]; patients: Patient[]; appointments: Appointment[]; tasks: Task[]; staff: Staff[]; ownerId: string }) {
  const { now, leads, patients, appointments, tasks, staff, ownerId } = opts;
  const iso = (t: number) => new Date(t).toISOString();
  const created = iso(now - 75 * DAY);

  const automations: Automation[] = [
    {
      id: "au_assign",
      name: "Assign new leads to reception",
      nameAr: "إسناد العملاء الجدد للاستقبال",
      description: { en: "Every new lead gets an owner straight away, balanced across the branch team.", ar: "كل عميل جديد بياخد مسؤول على طول، بالتساوي على فريق الفرع." },
      enabled: true,
      trigger: { type: "lead_created" },
      conditions: [],
      actions: [{ type: "assign_staff", staffId: "round_robin" }],
      createdAt: created,
      updatedAt: created,
      createdBy: ownerId,
    },
    {
      id: "au_nobook",
      name: "Follow up leads not booked in 24h",
      nameAr: "متابعة العملاء اللي محجزوش خلال 24 ساعة",
      description: { en: "Creates a follow-up task for the lead's owner when a lead hasn't booked after a day.", ar: "بيعمل مهمة متابعة لمسؤول العميل لو محجزش بعد يوم." },
      enabled: true,
      trigger: { type: "lead_no_booking", hours: 24 },
      conditions: [],
      actions: [{ type: "create_task", title: "Follow up with {name} — not booked yet", category: "follow_up", dueInHours: 4, priority: "high", assignee: "owner" }],
      createdAt: created,
      updatedAt: created,
      createdBy: ownerId,
    },
    {
      id: "au_reminder",
      name: "Appointment reminder (day before)",
      nameAr: "تذكير بالموعد (قبلها بيوم)",
      description: { en: "Sends a WhatsApp reminder 24 hours before every appointment.", ar: "بيبعت تذكير واتساب قبل كل موعد بـ 24 ساعة." },
      enabled: true,
      trigger: { type: "appointment_upcoming", hours: 24 },
      conditions: [],
      actions: [{ type: "send_message", channel: "whatsapp", template: "reminder" }],
      createdAt: created,
      updatedAt: created,
      createdBy: ownerId,
    },
    {
      id: "au_postvisit",
      name: "Post-visit follow-up",
      nameAr: "متابعة بعد الزيارة",
      description: { en: "After a completed visit, schedules a check-in call two days later.", ar: "بعد ما الزيارة تخلص، بيحدد مكالمة متابعة بعد يومين." },
      enabled: true,
      trigger: { type: "appointment_completed" },
      conditions: [],
      actions: [{ type: "create_task", title: "Post-visit check-in — {name}", category: "post_visit", dueInHours: 48, priority: "low", assignee: "owner" }],
      createdAt: created,
      updatedAt: created,
      createdBy: ownerId,
    },
    {
      id: "au_reactivate",
      name: "Reactivate patients inactive for 90 days",
      nameAr: "إعادة تنشيط المرضى الغايبين 90 يوم",
      description: { en: "Adds lapsed patients to the reactivation campaign audience and tags them.", ar: "بيضيف المرضى الغايبين لجمهور حملة إعادة التنشيط وبيعلّم عليهم." },
      enabled: true,
      trigger: { type: "patient_inactive", days: 90 },
      conditions: [{ field: "patientStatus", op: "is_not", value: "vip" }],
      actions: [
        { type: "add_to_campaign", campaign: "Reactivation — winter offer" },
        { type: "add_tag", tag: "Reactivation" },
      ],
      createdAt: created,
      updatedAt: created,
      createdBy: ownerId,
    },
    {
      id: "au_implant",
      name: "Fast lane for implant enquiries",
      nameAr: "أولوية لاستفسارات الزراعة",
      description: { en: "High-value implant leads get a 1-hour call task and a tag.", ar: "عملاء الزراعة (قيمة عالية) بياخدوا مهمة اتصال خلال ساعة وعلامة." },
      enabled: false,
      trigger: { type: "lead_created" },
      conditions: [{ field: "serviceId", op: "is", value: "sv_implant" }],
      actions: [
        { type: "create_task", title: "Call {name} within the hour — implant enquiry", category: "call", dueInHours: 1, priority: "urgent", assignee: "owner" },
        { type: "add_tag", tag: "High value" },
      ],
      createdAt: iso(now - 12 * DAY),
      updatedAt: iso(now - 12 * DAY),
      createdBy: ownerId,
    },
  ];

  const runs: AutomationRun[] = [];
  let n = 0;
  const run = (r: Omit<AutomationRun, "id">) => runs.push({ id: `ar_seed${(++n).toString(36)}`, ...r });
  const receptionists = staff.filter((s) => s.role === "receptionist" || s.role === "coordinator");

  // 1) Assignment on creation — last 30 days of leads
  for (const l of leads) {
    const t = new Date(l.createdAt).getTime();
    if (now - t > 30 * DAY) continue;
    const staffId = l.assignedTo ?? receptionists.find((s) => s.branchId === l.branchId)?.id ?? receptionists[0].id;
    run({ automationId: "au_assign", at: iso(t + 2_000), status: "success", leadId: l.id, patientId: l.patientId, appointmentId: null, source: "event", steps: [{ type: "assign_staff", status: "done", detail: { staffId } }] });
  }

  // 2) Not booked after 24h — the follow-up tasks that exist in the data
  for (const t of tasks) {
    if (t.category !== "follow_up" || !t.leadId) continue;
    run({ automationId: "au_nobook", at: t.createdAt, status: "success", leadId: t.leadId, patientId: t.patientId, appointmentId: null, source: "schedule", steps: [{ type: "create_task", status: "done", detail: { taskId: t.id } }] });
  }

  // 3) Reminders — appointments in the last 21 days and up to tomorrow
  appointments
    .filter((a) => {
      const s = new Date(a.startAt).getTime();
      return s > now - 21 * DAY && s - now < DAY && s - DAY < now;
    })
    .forEach((a, i) => {
      const at = new Date(a.startAt).getTime() - DAY;
      const failed = i % 23 === 7; // a few numbers without WhatsApp
      run({
        automationId: "au_reminder",
        at: iso(at),
        status: failed ? "failed" : "success",
        leadId: null,
        patientId: a.patientId,
        appointmentId: a.id,
        source: "schedule",
        steps: [failed ? { type: "send_message", status: "failed", detail: { reason: "no_whatsapp" } } : { type: "send_message", status: "simulated", detail: { channel: "whatsapp", template: "reminder" } }],
      });
    });

  // 4) Post-visit — link the post-visit tasks
  for (const t of tasks) {
    if (t.category !== "post_visit" || !t.patientId) continue;
    const appt = appointments.filter((a) => a.patientId === t.patientId && a.status === "completed" && a.startAt <= t.createdAt).pop();
    run({ automationId: "au_postvisit", at: t.createdAt, status: "success", leadId: t.leadId, patientId: t.patientId, appointmentId: appt?.id ?? null, source: "event", steps: [{ type: "create_task", status: "done", detail: { taskId: t.id } }] });
  }

  // 5) Reactivation — a weekly sweep found these inactive patients
  patients
    .filter((p) => p.status === "inactive")
    .slice(0, 18)
    .forEach((p, i) => {
      const at = now - (1 + (i % 4) * 7) * DAY - 9 * HOUR;
      run({
        automationId: "au_reactivate",
        at: iso(at),
        status: "success",
        leadId: null,
        patientId: p.id,
        appointmentId: null,
        source: "schedule",
        steps: [
          { type: "add_to_campaign", status: "done", detail: { campaign: "Reactivation — winter offer" } },
          { type: "add_tag", status: p.tags.includes("Reactivation") ? "skipped" : "done", detail: { tag: "Reactivation" } },
        ],
      });
      if (!p.tags.includes("Reactivation")) p.tags = [...p.tags, "Reactivation"];
    });

  runs.sort((a, b) => b.at.localeCompare(a.at));
  return { automations, automationRuns: runs };
}
