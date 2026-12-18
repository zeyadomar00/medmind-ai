"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { DashboardQuery, LeadInput, PatientInput, TaskInput } from "@/types/api";
import type { ID, LocalizedText, Staff } from "@/types";
import { useUi } from "@/stores/ui";
import { useMemo } from "react";

export const qk = {
  reference: ["reference"] as const,
  dashboard: (q: DashboardQuery) => ["dashboard", q] as const,
  notifications: ["notifications"] as const,
  search: (q: string) => ["search", q] as const,
  leads: ["leads"] as const,
  patients: ["patients"] as const,
  conversations: ["conversations"] as const,
  tasks: ["tasks"] as const,
  notes: ["notes"] as const,
};

/** Everything a mutation might affect — the demo invalidates broadly for consistency */
export function useInvalidateAll() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "reference" });
}

export function useReference() {
  const q = useQuery({ queryKey: qk.reference, queryFn: api.getReferenceData, staleTime: Infinity });
  const helpers = useMemo(() => {
    const staffById = new Map<ID, Staff>((q.data?.staff ?? []).map((s) => [s.id, s]));
    const serviceById = new Map((q.data?.services ?? []).map((s) => [s.id, s]));
    const branchById = new Map((q.data?.branches ?? []).map((b) => [b.id, b]));
    const currentUser = q.data ? staffById.get(q.data.currentUserId) : undefined;
    return { staffById, serviceById, branchById, currentUser };
  }, [q.data]);
  return { ...q, ...helpers };
}

export function useBranchName(): LocalizedText | null {
  const branchId = useUi((s) => s.branchId);
  const { branchById } = useReference();
  return branchId === "all" ? null : branchById.get(branchId)?.name ?? null;
}

export function useDashboard(period: DashboardQuery["period"]) {
  const branchId = useUi((s) => s.branchId);
  return useQuery({ queryKey: qk.dashboard({ period, branchId }), queryFn: () => api.getDashboardData({ period, branchId }), placeholderData: keepPreviousData });
}

export function useNotifications() {
  return useQuery({ queryKey: qk.notifications, queryFn: api.getNotifications, refetchInterval: 60_000 });
}

export function useNavCounts() {
  const branchId = useUi((s) => s.branchId);
  return useQuery({ queryKey: ["nav-counts", branchId], queryFn: () => api.getNavCounts(branchId) });
}

export function useGlobalSearch(query: string) {
  return useQuery({ queryKey: qk.search(query), queryFn: () => api.globalSearch(query), enabled: query.trim().length > 0, placeholderData: keepPreviousData });
}

export function useCreateLead() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (input: LeadInput) => api.createLead(input), onSuccess: invalidate });
}

export function useCreatePatient() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (input: PatientInput) => api.createPatient(input), onSuccess: invalidate });
}

export function useCreateTask() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (input: TaskInput) => api.createTask(input), onSuccess: invalidate });
}

export function useSetTaskStatus() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ id, status }: { id: ID; status: "open" | "done" }) => api.setTaskStatus(id, status), onSuccess: invalidate });
}

/** True only where demo data is allowed. False while loading or on error, so demo UI never flashes in a clinic deployment. */
export function useDemoMode(): boolean {
  const q = useQuery({ queryKey: ["app-config"], queryFn: api.getAppConfig, staleTime: Infinity, retry: 1 });
  return q.data?.demo === true;
}

export function useResetDemo() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: api.resetDemoData, onSuccess: () => qc.invalidateQueries() });
}
