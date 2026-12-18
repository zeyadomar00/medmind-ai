"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { AutomationRun, ID } from "@/types";
import type { AutomationInput } from "@/types/api";
import { useInvalidateAll } from "@/hooks/queries";

export const useAutomations = () => useQuery({ queryKey: ["automations", "list"], queryFn: api.getAutomations });

export const useAutomation = (id: ID | null) => useQuery({ queryKey: ["automations", "one", id], queryFn: () => api.getAutomation(id!), enabled: !!id });

export function useAutomationRuns(q: { automationId?: ID; status?: AutomationRun["status"]; page?: number; pageSize?: number }) {
  return useQuery({ queryKey: ["automations", "runs", q], queryFn: () => api.getAutomationRuns(q), placeholderData: keepPreviousData });
}

export function useSaveAutomation() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, input }: { id?: ID; input: Partial<AutomationInput> }) => (id ? api.updateAutomation(id, input) : api.createAutomation(input as AutomationInput)),
    onSuccess: invalidate,
  });
}

export function useDeleteAutomation() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (id: ID) => api.deleteAutomation(id), onSuccess: invalidate });
}

export function useRunAutomation() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (id: ID) => api.runAutomation(id), onSuccess: invalidate });
}
