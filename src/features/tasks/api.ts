"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { ID } from "@/types";
import type { TaskPatch, TaskQuery } from "@/types/api";
import { useInvalidateAll } from "@/hooks/queries";
import { useUi } from "@/stores/ui";

export function useTaskList(q: Omit<TaskQuery, "branchId">) {
  const branchId = useUi((s) => s.branchId);
  const query = { ...q, branchId };
  return useQuery({ queryKey: ["tasks", "list", query], queryFn: () => api.getTaskList(query), placeholderData: keepPreviousData });
}

export function useTaskCounts() {
  const branchId = useUi((s) => s.branchId);
  return useQuery({ queryKey: ["tasks", "counts", branchId], queryFn: () => api.getTaskCounts({ branchId }) });
}

export function useUpdateTask() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ id, patch }: { id: ID; patch: TaskPatch }) => api.updateTask(id, patch), onSuccess: invalidate });
}

export function useBulkUpdateTasks() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ ids, patch }: { ids: ID[]; patch: Pick<TaskPatch, "status" | "assignedTo"> }) => api.bulkUpdateTasks(ids, patch), onSuccess: invalidate });
}
