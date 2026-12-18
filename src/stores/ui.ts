import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ID, Locale, PipelineStage } from "@/types";
import type { AppointmentItem, TaskItem } from "@/types/api";

interface UiState {
  locale: Locale;
  sidebarCollapsed: boolean;
  branchId: ID | "all";
  readNotifications: string[];
  setLocale: (l: Locale) => void;
  toggleSidebar: () => void;
  setBranch: (id: ID | "all") => void;
  markNotificationsRead: (ids: string[]) => void;
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      locale: "en",
      sidebarCollapsed: false,
      branchId: "all",
      readNotifications: [],
      setLocale: (locale) => set({ locale }),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setBranch: (branchId) => set({ branchId }),
      markNotificationsRead: (ids) => set((s) => ({ readNotifications: Array.from(new Set([...s.readNotifications, ...ids])).slice(-300) })),
    }),
    { name: "medmind.ui" },
  ),
);

/** Global UI dialogs (quick create, search, reset) */
type DialogKey = "lead" | "patient" | "task" | "appointment" | "search" | "reset" | null;
interface DialogState {
  open: DialogKey;
  context: {
    patientId?: ID | null;
    leadId?: ID | null;
    editId?: ID;
    stage?: PipelineStage;
    /** Appointment being edited / rescheduled */
    appointment?: AppointmentItem;
    /** Task being edited */
    task?: TaskItem;
    /** Prefill for a new appointment (e.g. clicked calendar slot) */
    startAt?: string;
    doctorId?: ID;
  };
  show: (k: Exclude<DialogKey, null>, context?: DialogState["context"]) => void;
  close: () => void;
}
export const useDialogs = create<DialogState>((set) => ({
  open: null,
  context: {},
  show: (open, context = {}) => set({ open, context }),
  close: () => set({ open: null, context: {} }),
}));
