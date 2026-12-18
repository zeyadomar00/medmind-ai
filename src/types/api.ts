import type {
  Activity,
  Specialty,
  StaffRole,
  Branch,
  ClinicSettings,
  Service,
  Staff,
  Automation,
  Campaign,
  CampaignStatus,
  AutomationRun,
  Appointment,
  AppointmentStatus,
  Channel,
  Conversation,
  ConversationState,
  ID,
  ISODate,
  Lead,
  LeadSource,
  LocalizedText,
  Message,
  Note,
  Patient,
  PatientDocument,
  PipelineStage,
  Priority,
  Task,
  TaskCategory,
} from "./index";

export type DashboardPeriod = "7d" | "30d" | "90d" | "6m";

export interface DashboardQuery {
  period: DashboardPeriod;
  branchId: ID | "all";
}

export type KpiKey =
  | "total_leads"
  | "new_leads"
  | "conversion_rate"
  | "total_patients"
  | "new_patients"
  | "today_appointments"
  | "retention_rate"
  | "followups_due";

export interface Kpi {
  key: KpiKey;
  value: number;
  previous: number;
  changePct: number | null;
  format: "number" | "percent";
  /** When true, a decrease is good (e.g. follow-ups due) */
  lowerIsBetter?: boolean;
  trend: number[];
  comparison: "period" | "last_week_same_day" | "period_end";
}

export interface SeriesPoint {
  start: ISODate;
  granularity: "day" | "week" | "month";
  leads: number;
  converted: number;
  /** Completed visits in the bucket, and in the same slot of the previous period */
  visits: number;
  previousVisits: number;
  noShows: number;
  cancelled: number;
}

export interface FunnelStep {
  stage: PipelineStage;
  count: number;
  /** % of the first stage */
  pctOfTop: number;
  /** % conversion from the previous stage */
  stepRate: number | null;
}

export interface SourceStat {
  source: LeadSource;
  leads: number;
  converted: number;
  conversionRate: number;
  /** Share of all new leads in the period */
  share: number;
}

export type InsightType =
  | "source_growth"
  | "followup_backlog"
  | "cancellation_weekday"
  | "doctor_capacity"
  | "no_show_trend"
  | "lost_reason"
  | "satisfaction_drop"
  | "slow_response";

export interface Insight {
  id: string;
  type: InsightType;
  tone: "positive" | "warning" | "opportunity";
  params: Record<string, string | number>;
  /** Data the insight was computed from, shown as a reference */
  basis: { metric: string; sampleSize: number; window: string };
  href?: string;
}

export interface Subject {
  name: LocalizedText;
  patientId: ID | null;
  leadId: ID | null;
}

export interface ActivityItem extends Activity {
  subject: Subject | null;
  actorName: LocalizedText | null;
}

export interface ConversationSummary extends Conversation {
  contact: Subject;
  lastMessage: Pick<Message, "body" | "direction" | "author" | "kind" | "sentAt" | "attachments"> | null;
}

export interface AppointmentItem extends Appointment {
  patientName: LocalizedText;
  doctorName: LocalizedText;
  serviceName: LocalizedText;
}

export interface TaskItem extends Task {
  subject: Subject | null;
  overdue: boolean;
}

export interface LeadItem extends Lead {
  serviceName: LocalizedText;
}

export interface DashboardData {
  period: DashboardPeriod;
  range: { start: ISODate; end: ISODate; prevStart: ISODate; prevEnd: ISODate };
  kpis: Kpi[];
  series: SeriesPoint[];
  funnel: FunnelStep[];
  sources: SourceStat[];
  appointmentStatusToday: Partial<Record<AppointmentStatus, number>>;
  todayActivity: ActivityItem[];
  recentConversations: ConversationSummary[];
  recentLeads: LeadItem[];
  upcomingAppointments: AppointmentItem[];
  followUps: TaskItem[];
  insights: Insight[];
}

/* ---------- list queries ---------- */

export interface SortSpec<F extends string> {
  field: F;
  dir: "asc" | "desc";
}

export interface LeadQuery {
  search?: string;
  stages?: PipelineStage[];
  sources?: LeadSource[];
  status?: "open" | "lost" | "all";
  assignedTo?: ID | "unassigned";
  serviceId?: ID;
  branchId?: ID | "all";
  sort?: SortSpec<"name" | "createdAt" | "lastContactAt" | "followUpAt" | "stage" | "source">;
  page?: number;
  pageSize?: number;
}

export interface PatientListItem extends Patient {
  totalVisits: number;
  lastVisitAt: ISODate | null;
  nextAppointmentAt: ISODate | null;
  /** Attended ÷ (attended + no-shows), null before the first past visit */
  attendanceRate: number | null;
}

export interface PatientQuery {
  search?: string;
  statuses?: Patient["status"][];
  sources?: LeadSource[];
  tags?: string[];
  assignedTo?: ID;
  branchId?: ID | "all";
  sort?: SortSpec<"name" | "totalVisits" | "lastVisitAt" | "attendanceRate" | "createdAt">;
  page?: number;
  pageSize?: number;
}

export interface ConversationQuery {
  view?: "all" | "unassigned" | "mine" | ConversationState;
  channel?: Channel;
  search?: string;
  branchId?: ID | "all";
}

export interface SearchResult {
  patients: { id: ID; name: LocalizedText; phone: string; code: string }[];
  leads: { id: ID; name: LocalizedText; phone: string; stage: PipelineStage }[];
  conversations: { id: ID; name: LocalizedText; channel: Channel; preview: string }[];
}

export interface NotificationItem {
  id: string;
  kind: "new_lead" | "overdue_task" | "unassigned_conversation" | "appointment_soon" | "ai_draft";
  at: ISODate;
  params: Record<string, string | number>;
  name?: LocalizedText;
  href: string;
}

/* ---------- mutations ---------- */

export interface LeadInput {
  name: LocalizedText;
  phone: string;
  email?: string;
  gender: "male" | "female";
  source: LeadSource;
  serviceId: ID;
  branchId: ID;
  stage: PipelineStage;
  priority: Priority;
  assignedTo: ID | null;
  followUpAt: ISODate | null;
  tags: string[];
}

export interface PatientInput {
  name: LocalizedText;
  phone: string;
  email?: string;
  gender: "male" | "female";
  birthDate: ISODate;
  status: Patient["status"];
  source: LeadSource;
  branchId: ID;
  assignedTo: ID | null;
  tags: string[];
  marketingOptOut?: boolean;
}

export interface TaskInput {
  title: string;
  category: TaskCategory;
  patientId: ID | null;
  leadId: ID | null;
  assignedTo: ID;
  dueAt: ISODate;
  priority: Priority;
}

export interface AppointmentInput {
  patientId: ID;
  doctorId: ID;
  serviceId: ID;
  branchId: ID;
  startAt: ISODate;
  /** Defaults to the service duration */
  durationMin?: number;
  /** requested | pending (default) | confirmed */
  status?: AppointmentStatus;
  notes?: string;
}

export type AppointmentPatch = Partial<Omit<AppointmentInput, "patientId">>;

export interface AppointmentQuery {
  from: ISODate;
  to: ISODate;
  branchId?: ID | "all";
  doctorIds?: ID[];
  serviceIds?: ID[];
  statuses?: AppointmentStatus[];
  search?: string;
}

/** Clinic opening hours: daily 10:00–22:00, Friday is an evening clinic from 14:00 */
/** Opening hours are configurable (Settings → Working hours) — see lib/clinic-settings.ts */
export { openHourFor, closeHourFor } from "@/lib/clinic-settings";

export interface PatientDetail {
  patient: PatientListItem;
  lead: (Lead & { serviceName: LocalizedText }) | null;
  appointments: AppointmentItem[];
  conversations: (ConversationSummary & { messages: Message[] })[];
  notes: Note[];
  tasks: TaskItem[];
  activities: ActivityItem[];
  documents: PatientDocument[];
}

/* ---------- inbox AI assist ---------- */

export type ConversationIntent = "inquiry" | "booking" | "urgent" | "reschedule" | "results" | "thanks" | "general";
export type AiDraftMode = "generate" | "improve" | "shorten" | "translate";

export interface AiDraftResult {
  text: string;
  lang: "en" | "ar";
  /** Both language versions when known — enables translate */
  pair: LocalizedText | null;
  intent?: ConversationIntent;
}

export type AiNextAction =
  | { key: "assign_me" }
  | { key: "book"; urgent?: boolean }
  | { key: "template"; templateId: string }
  | { key: "reply" }
  | { key: "resolve" }
  | { key: "follow_up_task" }
  | { key: "none" };

export interface AiSummary {
  intent: ConversationIntent;
  messageCount: number;
  notesCount: number;
  startedAt: ISODate;
  lastIncomingAt: ISODate | null;
  lastAsk: LocalizedText | null;
  waitingOnUs: boolean;
  hasAttachments: boolean;
  language: "en" | "ar";
  next: AiNextAction[];
}

export interface ReplyTemplate {
  id: string;
  title: LocalizedText;
  body: LocalizedText;
}

export type InboxView = "all" | "unassigned" | "mine" | ConversationState;
export type InboxCounts = Record<InboxView, number>;

/* ---------- tasks module ---------- */

export type TaskView = "all" | "mine" | "today" | "upcoming" | "overdue" | "completed";
export type TaskCounts = Record<TaskView, number>;

export interface TaskQuery {
  view: TaskView;
  search?: string;
  assignedTo?: ID;
  categories?: TaskCategory[];
  priorities?: Priority[];
  branchId?: ID | "all";
  page?: number;
  pageSize?: number;
}

export type TaskPatch = Partial<Pick<Task, "title" | "category" | "assignedTo" | "dueAt" | "priority" | "patientId" | "leadId" | "status">>;

/* ---------- automations ---------- */

export interface AutomationItem extends Automation {
  stats: { runs30d: number; success30d: number; lastRunAt: ISODate | null };
}

export interface AutomationRunItem extends AutomationRun {
  subject: Subject | null;
  automationName: string;
}

export interface AutomationRunResult {
  matched: number;
  executed: number;
  runs: AutomationRunItem[];
}

export type AutomationInput = Pick<Automation, "name" | "enabled" | "trigger" | "conditions" | "actions"> & { description?: LocalizedText };

/* ---------- campaigns ---------- */

export interface CampaignResults {
  recipients: number;
  sent: number;
  delivered: number;
  /** null when the channel can't report reads (SMS) */
  read: number | null;
  replied: number;
  /** Real: recipients with an appointment after the send (within 30 days) */
  booked: number;
  conversionRate: number;
}

export interface CampaignItem extends Omit<Campaign, "recipientIds"> {
  /** Effective status (a scheduled campaign whose time has passed counts as completed) */
  status: CampaignStatus;
  audienceSize: number;
  results: CampaignResults | null;
}

export type RecipientStatus = "failed" | "delivered" | "read" | "replied" | "booked";
export interface CampaignRecipient {
  patientId: ID;
  name: LocalizedText;
  phone: string;
  status: RecipientStatus;
  bookedAt: ISODate | null;
}

export interface AudiencePreview {
  count: number;
  /** In the segment but no phone / email for this channel */
  excluded: number;
  sample: { id: ID; name: LocalizedText }[];
}

export type CampaignInput = Pick<Campaign, "name" | "channel" | "audience" | "message" | "subject" | "scheduledAt"> & { status?: "draft" | "scheduled" };

/* ---------- analytics ---------- */

/** Raw, branch-scoped rows the analytics center computes over (client-side, one implementation for both backends) */
export interface AnalyticsDataset {
  generatedAt: ISODate;
  branchId: ID | "all";
  branches: Branch[];
  staff: Staff[];
  services: Service[];
  leads: Lead[];
  patients: Patient[];
  appointments: Appointment[];
  conversations: Conversation[];
  messages: Pick<Message, "conversationId" | "direction" | "kind" | "author" | "staffId" | "sentAt" | "aiAssisted">[];
  tasks: Task[];
  campaigns: CampaignItem[];
  settings: ClinicSettings;
}

/* ---------- team & clinic setup ---------- */
export interface StaffInput {
  name: LocalizedText;
  role: StaffRole;
  branchId: ID;
  email?: string;
  phone?: string;
  specialty?: Specialty | "";
}
export interface BranchInput {
  name: LocalizedText;
  address?: LocalizedText;
  phone?: string;
}
export interface ServiceInput {
  name: LocalizedText;
  specialty: Specialty;
  durationMin: number;
}
