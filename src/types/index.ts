/**
 * Domain types for MedMind AI.
 * These mirror the shapes the Django REST API will return (snake_case
 * fields will be mapped to camelCase by the API client adapter).
 */

export type ID = string;
export type ISODate = string;

export type Locale = "en" | "ar";

export interface LocalizedText {
  en: string;
  ar: string;
}

export interface Branch {
  id: ID;
  name: LocalizedText;
  address: LocalizedText;
  phone: string;
}

/** coordinator = patient coordinator: front-desk staff who own leads and follow-ups */
export type StaffRole = "owner" | "manager" | "receptionist" | "doctor" | "coordinator";

export interface Staff {
  id: ID;
  name: LocalizedText;
  role: StaffRole;
  email: string;
  phone: string;
  branchId: ID;
  avatarHue: number;
  specialty?: Specialty;
  /** false = deactivated: hidden from assignment, can't sign in (undefined = active) */
  active?: boolean;
}

export type Specialty = "dentistry" | "dermatology" | "orthopedics" | "general";

export interface Service {
  id: ID;
  name: LocalizedText;
  specialty: Specialty;
  durationMin: number;
}

export type LeadSource =
  | "whatsapp"
  | "instagram"
  | "facebook"
  | "website"
  | "google"
  | "referral"
  | "walk_in";

export const PIPELINE_STAGES = [
  "new",
  "contacted",
  "qualified",
  "booking_requested",
  "booked",
  "converted",
] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export type LeadStatus = "open" | "lost";
export type Priority = "low" | "medium" | "high" | "urgent";

/** availability = no suitable appointment slot */
export type LostReason = "availability" | "no_response" | "competitor" | "timing" | "not_interested";

export interface Lead {
  id: ID;
  name: LocalizedText;
  phone: string;
  email?: string;
  gender: "male" | "female";
  source: LeadSource;
  serviceId: ID;
  branchId: ID;
  stage: PipelineStage;
  status: LeadStatus;
  lostReason?: LostReason;
  priority: Priority;
  tags: string[];
  assignedTo: ID | null;
  patientId: ID | null;
  createdAt: ISODate;
  lastContactAt: ISODate | null;
  followUpAt: ISODate | null;
  convertedAt: ISODate | null;
  stageChangedAt: ISODate;
}

export type PatientStatus = "new" | "active" | "inactive" | "vip";

export interface Patient {
  id: ID;
  code: string;
  name: LocalizedText;
  phone: string;
  email?: string;
  gender: "male" | "female";
  birthDate: ISODate;
  city: LocalizedText;
  status: PatientStatus;
  tags: string[];
  source: LeadSource;
  branchId: ID;
  assignedTo: ID | null;
  leadId: ID | null;
  createdAt: ISODate;
  /** Patient withdrew consent to marketing (campaigns skip them). Appointment care messages are unaffected. */
  marketingOptOut?: boolean;
}

export type AppointmentStatus =
  | "requested"
  | "pending"
  | "confirmed"
  | "arrived"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "no_show";

export interface Appointment {
  id: ID;
  patientId: ID;
  doctorId: ID;
  serviceId: ID;
  branchId: ID;
  startAt: ISODate;
  durationMin: number;
  status: AppointmentStatus;
  notes?: string;
  /** Post-visit patient feedback, 1–5 stars (completed visits only; null/absent = not rated) */
  rating?: number | null;
}

export type Channel = "whatsapp" | "instagram" | "messenger" | "website";

export type ConversationState =
  | "ai_pending"
  | "waiting_patient"
  | "waiting_staff"
  | "resolved";

/** queued = waiting for the provider (retried automatically) · simulated = channel not connected (dev/demo), nothing left the server */
export type MessageStatus = "sending" | "queued" | "sent" | "delivered" | "read" | "failed" | "simulated";

export interface Attachment {
  id: ID;
  name: string;
  kind: "image" | "pdf" | "audio";
  sizeKb: number;
}

export interface Message {
  id: ID;
  conversationId: ID;
  direction: "in" | "out";
  kind: "message" | "note";
  author: "contact" | "staff" | "ai";
  staffId?: ID;
  body: string;
  bodyTranslation?: string;
  sentAt: ISODate;
  status?: MessageStatus;
  attachments?: Attachment[];
  /** Sent from an AI draft that a staff member reviewed and approved */
  aiAssisted?: boolean;
  /** Provider error code when delivery failed */
  error?: string;
}

export interface Conversation {
  id: ID;
  channel: Channel;
  patientId: ID | null;
  leadId: ID | null;
  assignedTo: ID | null;
  state: ConversationState;
  priority: Priority;
  unread: number;
  lastMessageAt: ISODate;
  subject: string;
  /** Language the contact writes in */
  language: Locale;
  /** Pending AI-drafted reply awaiting staff approval (never auto-sent) */
  aiDraft?: LocalizedText | null;
  /** AI drafts staff discarded in this conversation (feeds AI analytics) */
  aiDismissed?: number;
}

export type TaskCategory =
  | "call"
  | "follow_up"
  | "confirm_appointment"
  | "reply_lead"
  | "post_visit";

export interface Task {
  id: ID;
  title: string;
  /** Optional Arabic title for system-generated tasks */
  titleAr?: string;
  category: TaskCategory;
  patientId: ID | null;
  leadId: ID | null;
  assignedTo: ID;
  dueAt: ISODate;
  priority: Priority;
  status: "open" | "done";
  createdAt: ISODate;
  completedAt: ISODate | null;
}

export interface Note {
  id: ID;
  patientId: ID | null;
  leadId: ID | null;
  authorId: ID;
  body: string;
  createdAt: ISODate;
}

export type ActivityType =
  | "lead_created"
  | "stage_changed"
  | "conversation_started"
  | "message_received"
  | "appointment_booked"
  | "appointment_completed"
  | "appointment_cancelled"
  | "task_created"
  | "task_completed"
  | "feedback_received"
  | "note_added"
  | "patient_created"
  | "assigned";

export interface Activity {
  id: ID;
  type: ActivityType;
  patientId: ID | null;
  leadId: ID | null;
  actorId: ID | null;
  at: ISODate;
  /** Free-form structured details used to render the activity line */
  meta: Record<string, string | number>;
}

export interface PatientDocument {
  id: ID;
  patientId: ID;
  name: string;
  kind: "xray" | "lab" | "prescription" | "report" | "consent";
  sizeKb: number;
  uploadedAt: ISODate;
  uploadedBy: ID;
}

export interface Database {
  version: number;
  generatedAt: ISODate;
  /** Set once the user changes anything — then we time-shift instead of regenerating */
  modified?: boolean;
  branches: Branch[];
  staff: Staff[];
  services: Service[];
  leads: Lead[];
  patients: Patient[];
  appointments: Appointment[];
  conversations: Conversation[];
  messages: Message[];
  tasks: Task[];
  notes: Note[];
  activities: Activity[];
  documents: PatientDocument[];
  automations: Automation[];
  automationRuns: AutomationRun[];
  campaigns: Campaign[];
  settings: ClinicSettings;
}

export interface ClinicSettings {
  /** AI receptionist setup; null until the clinic saves it (the UI starts from defaults) */
  receptionist?: ReceptionistConfig | null;
  /** Everything below is optional — missing parts fall back to defaults (see lib/clinic-settings.ts) */
  profile?: ClinicProfile | null;
  hours?: ClinicHours[] | null;
  booking?: BookingSettings | null;
  crm?: CrmSettings | null;
  pipeline?: PipelineSettings | null;
  notifications?: Partial<Record<NotificationKind, boolean>> | null;
  ai?: AiSettings | null;
}

export interface ClinicProfile {
  name: LocalizedText;
  phone: string;
  email: string;
  website: string;
  address: LocalizedText;
}

/** Whole hours, 0–24. One row per weekday (0 = Sunday). */
export interface ClinicHours {
  weekday: number;
  open: boolean;
  from: number;
  to: number;
}

export interface BookingSettings {
  slotMinutes: 15 | 30 | 60;
  /** Bookings must start at least this many hours from now (0 = any time later today) */
  minNoticeHours: number;
  /** Gap kept free between a doctor's visits, minutes (enforced by the Django API) */
  bufferMinutes?: number;
}

export interface CrmSettings {
  /** New leads without an owner: leave unassigned, or give them to the front-desk member of that branch with the fewest open leads */
  autoAssign: "none" | "round_robin";
  /** New leads get a follow-up this many hours after creation (0 = none) */
  followUpHours: number;
}

export interface PipelineSettings {
  /** A lead with no contact for this many days is flagged as stale */
  staleDays: number;
}

export type NotificationKind = "new_lead" | "overdue_task" | "unassigned_conversation" | "appointment_soon" | "ai_draft";

export interface AiSettings {
  /** Show AI-drafted replies in the inbox (always staff-approved before sending) */
  inboxDrafts: boolean;
}

/* ------------------------------------------------------------------ */
/* AI receptionist                                                     */
/* ------------------------------------------------------------------ */

export type ReceptionistTone = "friendly" | "professional" | "concise";
export type ReceptionistCapability = "faqs" | "collectInfo" | "qualify" | "suggestServices" | "availability" | "bookingRequests" | "handoff";

export interface ReceptionistHours {
  /** 0 = Sunday … 6 = Saturday */
  weekday: number;
  open: boolean;
  /** "HH:MM" */
  from: string;
  to: string;
}

export interface ReceptionistFaq {
  id: ID;
  q: LocalizedText;
  a: LocalizedText;
}

export interface ReceptionistConfig {
  enabled: boolean;
  clinicName: LocalizedText;
  phone: string;
  address: LocalizedText;
  about: LocalizedText;
  /** Services the AI may talk about and book */
  serviceIds: ID[];
  hours: ReceptionistHours[];
  /** Doctors the AI may offer */
  doctorIds: ID[];
  faqs: ReceptionistFaq[];
  tone: ReceptionistTone;
  languages: Locale[];
  capabilities: Record<ReceptionistCapability, boolean>;
  updatedAt: ISODate | null;
}

/* ------------------------------------------------------------------ */
/* Campaigns (no real sending — delivery is simulated)                 */
/* ------------------------------------------------------------------ */

export type CampaignChannel = "whatsapp" | "sms" | "email";
export type CampaignStatus = "draft" | "scheduled" | "completed";

/** Who receives it. Every filter narrows the audience; empty = no restriction. */
export interface CampaignAudience {
  patientStatuses: PatientStatus[];
  sources: LeadSource[];
  branchId: ID | "all";
  tags: string[];
  /** Visited for one of these specialties at least once */
  specialties: Specialty[];
  /** Last completed visit older than N days (or never) */
  inactiveDays: number | null;
  /** Has an appointment in the next N days */
  appointmentWithinDays: number | null;
}

export interface Campaign {
  id: ID;
  name: string;
  nameAr?: string;
  channel: CampaignChannel;
  status: CampaignStatus;
  audience: CampaignAudience;
  /** Patients added by automations ("Add to campaign"), on top of the audience filters */
  extraPatientIds: ID[];
  /** Variables: {first_name}, {clinic} */
  message: LocalizedText;
  /** Email only */
  subject?: LocalizedText;
  scheduledAt: ISODate | null;
  sentAt: ISODate | null;
  /** Snapshot taken when sent */
  recipientIds: ID[];
  createdAt: ISODate;
  createdBy: ID;
}

/* ------------------------------------------------------------------ */
/* Automations: Trigger → Conditions → Actions                         */
/* ------------------------------------------------------------------ */

export type AutomationTrigger =
  | { type: "lead_created" }
  | { type: "lead_no_booking"; hours: number }
  | { type: "appointment_upcoming"; hours: number }
  | { type: "appointment_completed" }
  | { type: "patient_inactive"; days: number };
export type AutomationTriggerType = AutomationTrigger["type"];

export type ConditionField = "source" | "branchId" | "serviceId" | "priority" | "patientStatus" | "tag";
export interface AutomationCondition {
  field: ConditionField;
  op: "is" | "is_not";
  value: string;
}

export type AutomationAction =
  | { type: "assign_staff"; staffId: ID | "round_robin" }
  | { type: "create_task"; title: string; category: TaskCategory; dueInHours: number; priority: Priority; assignee: ID | "owner" }
  | { type: "send_message"; channel: "whatsapp" | "sms" | "email"; template: "reminder" | "follow_up" | "reactivation" | "welcome" }
  | { type: "add_tag"; tag: string }
  | { type: "move_stage"; stage: PipelineStage }
  | { type: "add_to_campaign"; campaign: string };
export type AutomationActionType = AutomationAction["type"];

export interface Automation {
  id: ID;
  name: string;
  /** Optional Arabic name for the built-in examples */
  nameAr?: string;
  description?: LocalizedText;
  enabled: boolean;
  trigger: AutomationTrigger;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
  createdAt: ISODate;
  updatedAt: ISODate;
  createdBy: ID;
}

export interface AutomationRunStep {
  type: AutomationActionType;
  /** done = changed data · simulated = recorded, never sent (demo) · skipped/failed with a reason */
  status: "done" | "simulated" | "skipped" | "failed";
  /** e.g. { taskId } / { staffId } / { tag } / { reason } */
  detail?: Record<string, string>;
}

export interface AutomationRun {
  id: ID;
  automationId: ID;
  at: ISODate;
  status: "success" | "partial" | "failed" | "skipped";
  /** What the run was about */
  leadId: ID | null;
  patientId: ID | null;
  appointmentId: ID | null;
  /** manual = "Run now", event = fired by a change in the app, schedule = periodic job */
  source: "event" | "manual" | "schedule";
  steps: AutomationRunStep[];
}

/** DRF-style paginated response */
export interface Paginated<T> {
  count: number;
  page: number;
  pageSize: number;
  results: T[];
}
