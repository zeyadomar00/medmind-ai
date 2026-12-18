/**
 * Public API surface used by the UI.
 *
 * Every function has the same signature in mock and Django mode, so
 * swapping the backend means flipping NEXT_PUBLIC_API_MODE — the UI and
 * TanStack Query hooks stay unchanged.
 */
import type { Appointment, AppointmentStatus, Automation, AutomationRun, Branch, Campaign, ClinicSettings, Service, Staff, Conversation, ID, Lead, LocalizedText, Message, Note, Paginated, Patient, PatientDocument, PipelineStage, Priority, Task } from "@/types";
import type {
  AnalyticsDataset,
  BranchInput,
  ServiceInput,
  StaffInput,
  AudiencePreview,
  CampaignInput,
  CampaignItem,
  CampaignRecipient,
  RecipientStatus,
  AutomationInput,
  AutomationItem,
  AutomationRunItem,
  AutomationRunResult,
  AiDraftMode,
  AiDraftResult,
  AiSummary,
  InboxCounts,
  ReplyTemplate,
  TaskCounts,
  TaskPatch,
  TaskQuery,
  AppointmentInput,
  AppointmentItem,
  AppointmentPatch,
  AppointmentQuery,
  PatientDetail,
  ConversationQuery,
  ConversationSummary,
  DashboardData,
  DashboardQuery,
  LeadInput,
  LeadItem,
  LeadQuery,
  NotificationItem,
  PatientInput,
  PatientListItem,
  PatientQuery,
  SearchResult,
  TaskInput,
  TaskItem,
} from "@/types/api";
import * as mockDashboard from "@/lib/mock-api/handlers/dashboard";
import * as mockLeads from "@/lib/mock-api/handlers/leads";
import * as mockPatients from "@/lib/mock-api/handlers/patients";
import * as mockConversations from "@/lib/mock-api/handlers/conversations";
import * as mockMisc from "@/lib/mock-api/handlers/misc";
import * as mockAi from "@/lib/mock-api/handlers/ai";
import * as mockAutomations from "@/lib/mock-api/handlers/automations";
import * as mockCampaigns from "@/lib/mock-api/handlers/campaigns";
import * as mockAnalytics from "@/lib/mock-api/handlers/analytics";
import * as mockAdmin from "@/lib/mock-api/handlers/admin";
import type { ReferenceData } from "@/lib/mock-api/handlers/misc";
import type { LeadDetail } from "@/lib/mock-api/handlers/leads";
import type { LostReason } from "@/types";
import type { Answer as AnalystAnswer } from "@/features/ai-analyst/engine";
export type { LeadDetail };
import { API_MODE, http } from "./http";

const mock = API_MODE === "mock";
export type { ReferenceData };

/* Reference */
export const getReferenceData = (): Promise<ReferenceData> => (mock ? mockMisc.getReferenceData() : http.get("/reference/"));

/* Dashboard */
export const getDashboardData = (q: DashboardQuery): Promise<DashboardData> => (mock ? mockDashboard.getDashboardData(q) : http.get("/dashboard/", q));

/* Leads */
export const getLeads = (q: LeadQuery): Promise<Paginated<LeadItem>> => (mock ? mockLeads.getLeads(q) : http.get("/leads/", q));
export const getLeadById = (id: ID): Promise<LeadItem | null> => (mock ? mockLeads.getLeadById(id) : http.get(`/leads/${id}/`));
export const createLead = (input: LeadInput): Promise<Lead> => (mock ? mockLeads.createLead(input) : http.post("/leads/", input));
export const updateLead = (id: ID, patch: Partial<LeadInput> & { lostReason?: LostReason }): Promise<Lead> => (mock ? mockLeads.updateLead(id, patch) : http.patch(`/leads/${id}/`, patch));
export const updateLeadStage = (id: ID, stage: PipelineStage | "lost", lostReason?: LostReason): Promise<Lead> =>
  mock ? mockLeads.updateLeadStage(id, stage, lostReason) : http.post(`/leads/${id}/stage/`, { stage, lostReason });
export const bulkUpdateLeadStage = (ids: ID[], stage: PipelineStage | "lost") => (mock ? mockLeads.bulkUpdateLeadStage(ids, stage) : http.post<{ updated: number }>("/leads/bulk-stage/", { ids, stage }));
export const getLeadDetail = (id: ID): Promise<LeadDetail | null> => (mock ? mockLeads.getLeadDetail(id) : http.get(`/leads/${id}/detail/`));
export const deleteLeads = (ids: ID[]) => (mock ? mockLeads.deleteLeads(ids) : http.post<{ deleted: number }>("/leads/bulk-delete/", { ids }));
export const bulkAssignLeads = (ids: ID[], staffId: ID | null) => (mock ? mockLeads.bulkAssignLeads(ids, staffId) : http.post<{ updated: number }>("/leads/bulk-assign/", { ids, staffId }));

/* Patients */
export const getPatients = (q: PatientQuery): Promise<Paginated<PatientListItem>> => (mock ? mockPatients.getPatients(q) : http.get("/patients/", q));
export const getPatientById = (id: ID): Promise<PatientListItem | null> => (mock ? mockPatients.getPatientById(id) : http.get(`/patients/${id}/`));
export const createPatient = (input: PatientInput): Promise<Patient> => (mock ? mockPatients.createPatient(input) : http.post("/patients/", input));
export const updatePatient = (id: ID, patch: Partial<PatientInput>): Promise<Patient> => (mock ? mockPatients.updatePatient(id, patch) : http.patch(`/patients/${id}/`, patch));
export const deletePatients = (ids: ID[]) => (mock ? mockPatients.deletePatients(ids) : http.post<{ deleted: number }>("/patients/bulk-delete/", { ids }));
export const bulkUpdatePatients = (ids: ID[], patch: Partial<Pick<Patient, "status" | "assignedTo">>) =>
  mock ? mockPatients.bulkUpdatePatients(ids, patch) : http.post<{ updated: number }>("/patients/bulk-update/", { ids, ...patch });
export const getPatientDetail = (id: ID): Promise<PatientDetail | null> => (mock ? mockPatients.getPatientDetail(id) : http.get(`/patients/${id}/detail/`));
export const getPatientTags = (): Promise<string[]> => (mock ? mockPatients.getPatientTags() : http.get("/patients/tags/"));
export const addPatientDocument = (patientId: ID, input: Pick<PatientDocument, "name" | "kind" | "sizeKb">): Promise<PatientDocument> =>
  mock ? mockPatients.addPatientDocument(patientId, input) : http.post(`/patients/${patientId}/documents/`, input);
export const deletePatientDocument = (id: ID) => (mock ? mockPatients.deletePatientDocument(id) : http.delete<{ deleted: number }>(`/documents/${id}/`));

/* Appointments (minimal until the Phase 2 module) */
export const getAppointments = (q: AppointmentQuery): Promise<AppointmentItem[]> => (mock ? mockPatients.getAppointments(q) : http.get("/appointments/", q));
export const createAppointment = (input: AppointmentInput): Promise<Appointment> => (mock ? mockPatients.createAppointment(input) : http.post("/appointments/", input));
export const updateAppointment = (id: ID, patch: AppointmentPatch): Promise<Appointment> => (mock ? mockPatients.updateAppointment(id, patch) : http.patch(`/appointments/${id}/`, patch));
export const setAppointmentStatus = (id: ID, status: AppointmentStatus): Promise<Appointment> =>
  mock ? mockPatients.setAppointmentStatus(id, status) : http.patch(`/appointments/${id}/`, { status });
/** Post-visit patient feedback (1–5 stars) on a completed visit; null clears it */
export const rateAppointment = (id: ID, rating: number | null): Promise<Appointment> =>
  mock ? mockPatients.rateAppointment(id, rating) : http.patch(`/appointments/${id}/`, { rating });

/* Conversations */
export const getConversations = (q: ConversationQuery): Promise<ConversationSummary[]> => (mock ? mockConversations.getConversations(q) : http.get("/conversations/", q));
export const getConversationById = (id: ID): Promise<{ conversation: ConversationSummary; messages: Message[] } | null> =>
  mock ? mockConversations.getConversationById(id) : http.get(`/conversations/${id}/`);
export const sendMessage = (id: ID, input: { body: string; kind: "message" | "note"; aiAssisted?: boolean }): Promise<Message> =>
  mock ? mockConversations.sendMessage(id, input) : http.post(`/conversations/${id}/messages/`, input);
export const getInboxCounts = (q: Pick<ConversationQuery, "branchId" | "channel">): Promise<InboxCounts> => (mock ? mockConversations.getInboxCounts(q) : http.get("/conversations/counts/", q));
export const setConversationPriority = (id: ID, priority: Priority): Promise<Conversation> =>
  mock ? mockConversations.setConversationPriority(id, priority) : http.patch(`/conversations/${id}/`, { priority });

/* Inbox AI assist — drafts are never sent without staff approval */
export const aiDraft = (id: ID, mode: AiDraftMode, input?: { text?: string; lang?: "en" | "ar"; source?: LocalizedText | null }): Promise<AiDraftResult> =>
  mock ? mockAi.aiDraft(id, mode, input) : http.post(`/conversations/${id}/ai/draft/`, { mode, ...input });
export const aiSummarize = (id: ID): Promise<AiSummary> => (mock ? mockAi.aiSummarize(id) : http.post(`/conversations/${id}/ai/summary/`));
export const dismissAiDraft = (id: ID) => (mock ? mockAi.dismissAiDraft(id) : http.post(`/conversations/${id}/ai/dismiss/`));
export const getReplyTemplates = (): Promise<ReplyTemplate[]> => (mock ? mockAi.getReplyTemplates() : http.get("/reply-templates/"));
/** Demo only: makes the contact answer so the inbox feels alive */
export const simulateContactReply = (id: ID): Promise<Message | null> => (mock ? mockAi.simulateContactReply(id) : Promise.resolve(null));
export const markConversationRead = (id: ID) => (mock ? mockConversations.markConversationRead(id) : http.post(`/conversations/${id}/read/`));
export const assignConversation = (id: ID, staffId: ID | null): Promise<Conversation> => (mock ? mockConversations.assignConversation(id, staffId) : http.post(`/conversations/${id}/assign/`, { staffId }));
export const resolveConversation = (id: ID, resolved = true): Promise<Conversation> => (mock ? mockConversations.resolveConversation(id, resolved) : http.post(`/conversations/${id}/resolve/`, { resolved }));

/* Tasks & notes */
export const getTasks = (q: { patientId?: ID; leadId?: ID; status?: "open" | "done" }): Promise<TaskItem[]> => (mock ? mockMisc.getTasks(q) : http.get("/tasks/", q));
export const createTask = (input: TaskInput): Promise<Task> => (mock ? mockMisc.createTask(input) : http.post("/tasks/", input));
export const setTaskStatus = (id: ID, status: "open" | "done"): Promise<Task> => (mock ? mockMisc.setTaskStatus(id, status) : http.patch(`/tasks/${id}/`, { status }));
export const getTaskList = (q: TaskQuery): Promise<Paginated<TaskItem>> => (mock ? mockMisc.getTaskList(q) : http.get("/tasks/query/", q));
export const getTaskCounts = (q: Pick<TaskQuery, "branchId">): Promise<TaskCounts> => (mock ? mockMisc.getTaskCounts(q) : http.get("/tasks/counts/", q));
export const updateTask = (id: ID, patch: TaskPatch): Promise<Task> => (mock ? mockMisc.updateTask(id, patch) : http.patch(`/tasks/${id}/`, patch));
export const bulkUpdateTasks = (ids: ID[], patch: Pick<TaskPatch, "status" | "assignedTo">) =>
  mock ? mockMisc.bulkUpdateTasks(ids, patch) : http.post<{ updated: number }>("/tasks/bulk/", { ids, ...patch });
export const getNotes = (q: { patientId?: ID; leadId?: ID }): Promise<Note[]> => (mock ? mockMisc.getNotes(q) : http.get("/notes/", q));
export const addNote = (input: { patientId: ID | null; leadId: ID | null; body: string }): Promise<Note> => (mock ? mockMisc.addNote(input) : http.post("/notes/", input));

/* Global */
export const globalSearch = (query: string): Promise<SearchResult> => (mock ? mockMisc.globalSearch(query) : http.get("/search/", { q: query }));
export const getNotifications = (): Promise<NotificationItem[]> => (mock ? mockMisc.getNotifications() : http.get("/notifications/"));
export const getNavCounts = (branchId: ID | "all"): Promise<{ inbox: number; leads: number }> => (mock ? mockMisc.getNavCounts(branchId) : http.get("/nav-counts/", { branch: branchId }));
export const resetDemoData = () => (mock ? mockMisc.resetDemoData() : http.post<{ ok: true }>("/demo/reset/"));

/* Automations */
export const getAutomations = (): Promise<AutomationItem[]> => (mock ? mockAutomations.getAutomations() : http.get("/automations/"));
export const getAutomation = (id: ID): Promise<AutomationItem | null> => (mock ? mockAutomations.getAutomation(id) : http.get(`/automations/${id}/`));
export const createAutomation = (input: AutomationInput): Promise<Automation> => (mock ? mockAutomations.createAutomation(input) : http.post("/automations/", input));
export const updateAutomation = (id: ID, patch: Partial<AutomationInput>): Promise<Automation> => (mock ? mockAutomations.updateAutomation(id, patch) : http.patch(`/automations/${id}/`, patch));
export const deleteAutomation = (id: ID) => (mock ? mockAutomations.deleteAutomation(id) : http.delete<{ deleted: number }>(`/automations/${id}/`));
export const previewAutomation = (input: Pick<AutomationInput, "trigger" | "conditions">, id?: ID): Promise<{ matched: number }> =>
  mock ? mockAutomations.previewAutomation(input, id) : http.post("/automations/preview/", { ...input, id });
export const runAutomation = (id: ID): Promise<AutomationRunResult> => (mock ? mockAutomations.runAutomation(id) : http.post(`/automations/${id}/run/`));
export const getAutomationRuns = (q: { automationId?: ID; status?: AutomationRun["status"]; page?: number; pageSize?: number }): Promise<Paginated<AutomationRunItem>> =>
  mock ? mockAutomations.getAutomationRuns(q) : http.get("/automations/runs/", q);

/* Campaigns (sending is simulated) */
export const getCampaigns = (): Promise<CampaignItem[]> => (mock ? mockCampaigns.getCampaigns() : http.get("/campaigns/"));
export const getCampaign = (id: ID): Promise<CampaignItem | null> => (mock ? mockCampaigns.getCampaign(id) : http.get(`/campaigns/${id}/`));
export const createCampaign = (input: CampaignInput): Promise<Campaign> => (mock ? mockCampaigns.createCampaign(input) : http.post("/campaigns/", input));
export const updateCampaign = (id: ID, patch: Partial<CampaignInput>): Promise<Campaign> => (mock ? mockCampaigns.updateCampaign(id, patch) : http.patch(`/campaigns/${id}/`, patch));
export const deleteCampaign = (id: ID) => (mock ? mockCampaigns.deleteCampaign(id) : http.delete<{ deleted: number }>(`/campaigns/${id}/`));
export const sendCampaign = (id: ID): Promise<Campaign> => (mock ? mockCampaigns.sendCampaign(id) : http.post(`/campaigns/${id}/send/`));
export const previewAudience = (input: Pick<Campaign, "audience" | "channel"> & { extraPatientIds?: ID[] }): Promise<AudiencePreview> =>
  mock ? mockCampaigns.previewAudience(input) : http.post("/campaigns/audience-preview/", input);
export const getCampaignRecipients = (id: ID, q: { status?: RecipientStatus; page?: number; pageSize?: number }): Promise<Paginated<CampaignRecipient>> =>
  mock ? mockCampaigns.getCampaignRecipients(id, q) : http.get(`/campaigns/${id}/recipients/`, q);

/* Analytics (owners & managers in Django mode) */
/** Retry a failed outbound message (Django only; the demo never fails) */
export const retryMessage = (id: ID): Promise<Message> => (mock ? Promise.reject(new Error("demo")) : http.post(`/messages/${id}/retry/`));
/** Server-side AI analyst: whitelisted database queries + optional model wording, scoped to the user's branches */
export const askAnalyst = (question: string, branchId: ID | "all"): Promise<{ en: AnalystAnswer; ar: AnalystAnswer; provider: string; query: string }> =>
  http.post(`/ai/analyst/ask/?branchId=${encodeURIComponent(branchId)}`, { question });
export const getAnalyticsDataset = (branchId: ID | "all"): Promise<AnalyticsDataset> => (mock ? mockAnalytics.getAnalyticsDataset(branchId) : http.get("/analytics/dataset/", { branchId }));
/* Team & clinic setup (owners & managers change) */
export const createStaff = (input: StaffInput): Promise<Staff> => (mock ? mockAdmin.createStaff(input) : http.post("/staff/", input));
export const updateStaff = (id: ID, patch: Partial<StaffInput> & { active?: boolean }): Promise<Staff> => (mock ? mockAdmin.updateStaff(id, patch) : http.patch(`/staff/${id}/`, patch));
export const createBranch = (input: BranchInput): Promise<Branch> => (mock ? mockAdmin.createBranch(input) : http.post("/branches/", input));
export const updateBranch = (id: ID, patch: Partial<BranchInput>): Promise<Branch> => (mock ? mockAdmin.updateBranch(id, patch) : http.patch(`/branches/${id}/`, patch));
export const createService = (input: ServiceInput): Promise<Service> => (mock ? mockAdmin.createService(input) : http.post("/services/", input));
export const updateService = (id: ID, patch: Partial<ServiceInput>): Promise<Service> => (mock ? mockAdmin.updateService(id, patch) : http.patch(`/services/${id}/`, patch));

export const getClinicSettings = (): Promise<ClinicSettings> => (mock ? mockAnalytics.getClinicSettings() : http.get("/settings/"));
export const updateClinicSettings = (patch: Partial<ClinicSettings>): Promise<ClinicSettings> => (mock ? mockAnalytics.updateClinicSettings(patch) : http.patch("/settings/", patch));

/** Per-deployment UI flags. `demo` is true only where demo data is allowed (never in a customer deployment). */
export interface AppConfig {
  demo: boolean;
}
export const getAppConfig = (): Promise<AppConfig> => (mock ? Promise.resolve({ demo: true }) : http.get("/app/config/"));

/* Auth (Django mode only — the mock has a single signed-in demo user) */
export interface Me {
  staff: import("@/types").Staff;
  seesAllBranches: boolean;
}
export const getMe = (): Promise<Me> => http.get("/auth/me/");
export const login = (email: string, password: string): Promise<Me> => http.post("/auth/login/", { email, password });
export const logout = () => http.post<{ ok: true }>("/auth/logout/");
export const requestPasswordReset = (email: string) => http.post<{ ok: true }>("/auth/password/reset/", { email });
export const confirmPasswordReset = (uid: string, token: string, newPassword: string) => http.post<{ ok: true }>("/auth/password/reset/confirm/", { uid, token, newPassword });
export const changePassword = (currentPassword: string, newPassword: string) => http.post<{ ok: true }>("/auth/password/change/", { currentPassword, newPassword });
export { API_MODE };
