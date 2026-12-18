"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { ID, LostReason, PipelineStage } from "@/types";
import type { LeadInput, LeadQuery } from "@/types/api";
import { useInvalidateAll } from "@/hooks/queries";
import { useUi } from "@/stores/ui";

export function useLeads(q: Omit<LeadQuery, "branchId">) {
  const branchId = useUi((s) => s.branchId);
  const query = { ...q, branchId };
  return useQuery({ queryKey: ["leads", "list", query], queryFn: () => api.getLeads(query), placeholderData: keepPreviousData });
}

export function useLeadDetail(id: ID | null) {
  return useQuery({ queryKey: ["leads", "detail", id], queryFn: () => api.getLeadDetail(id!), enabled: !!id });
}

export function useUpdateLead() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ id, patch }: { id: ID; patch: Partial<LeadInput> }) => api.updateLead(id, patch), onSuccess: invalidate });
}

export function useUpdateLeadStage() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, stage, lostReason }: { id: ID; stage: PipelineStage | "lost"; lostReason?: LostReason }) => api.updateLeadStage(id, stage, lostReason),
    onSuccess: invalidate,
  });
}

export function useDeleteLeads() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (ids: ID[]) => api.deleteLeads(ids), onSuccess: invalidate });
}

export function useBulkAssignLeads() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ ids, staffId }: { ids: ID[]; staffId: ID | null }) => api.bulkAssignLeads(ids, staffId), onSuccess: invalidate });
}

export function useBulkLeadStage() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ ids, stage }: { ids: ID[]; stage: PipelineStage | "lost" }) => api.bulkUpdateLeadStage(ids, stage), onSuccess: invalidate });
}

export function useAddNote() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (input: { patientId: ID | null; leadId: ID | null; body: string }) => api.addNote(input), onSuccess: invalidate });
}
