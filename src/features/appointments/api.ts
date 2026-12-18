"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { ID } from "@/types";
import type { AppointmentPatch, AppointmentQuery } from "@/types/api";
import { useInvalidateAll } from "@/hooks/queries";
import { useUi } from "@/stores/ui";

export function useAppointments(q: Omit<AppointmentQuery, "branchId"> | null, opts: { branchAware?: boolean } = { branchAware: true }) {
  const branchId = useUi((s) => s.branchId);
  const query = q ? { ...q, branchId: opts.branchAware === false ? "all" : branchId } : null;
  return useQuery({
    queryKey: ["appointments", "range", query],
    queryFn: () => api.getAppointments(query!),
    enabled: !!query,
    placeholderData: keepPreviousData,
  });
}

export function useUpdateAppointment() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ id, patch }: { id: ID; patch: AppointmentPatch }) => api.updateAppointment(id, patch), onSuccess: invalidate });
}
