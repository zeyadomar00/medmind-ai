"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { AppointmentStatus, ID, Patient, PatientDocument } from "@/types";
import type { AppointmentInput, PatientInput, PatientQuery } from "@/types/api";
import { useInvalidateAll } from "@/hooks/queries";
import { useUi } from "@/stores/ui";

export function usePatients(q: Omit<PatientQuery, "branchId">) {
  const branchId = useUi((s) => s.branchId);
  const query = { ...q, branchId };
  return useQuery({ queryKey: ["patients", "list", query], queryFn: () => api.getPatients(query), placeholderData: keepPreviousData });
}

export function usePatientDetail(id: ID | null) {
  return useQuery({ queryKey: ["patients", "detail", id], queryFn: () => api.getPatientDetail(id!), enabled: !!id });
}

export function usePatientTags() {
  return useQuery({ queryKey: ["patients", "tags"], queryFn: api.getPatientTags });
}

export function useUpdatePatient() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ id, patch }: { id: ID; patch: Partial<PatientInput> }) => api.updatePatient(id, patch), onSuccess: invalidate });
}

export function useBulkUpdatePatients() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ ids, patch }: { ids: ID[]; patch: Partial<Pick<Patient, "status" | "assignedTo">> }) => api.bulkUpdatePatients(ids, patch), onSuccess: invalidate });
}

export function useDeletePatients() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (ids: ID[]) => api.deletePatients(ids), onSuccess: invalidate });
}

export function useAddDocument() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ patientId, input }: { patientId: ID; input: Pick<PatientDocument, "name" | "kind" | "sizeKb"> }) => api.addPatientDocument(patientId, input),
    onSuccess: invalidate,
  });
}

export function useDeleteDocument() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (id: ID) => api.deletePatientDocument(id), onSuccess: invalidate });
}

export function useCreateAppointment() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (input: AppointmentInput) => api.createAppointment(input), onSuccess: invalidate });
}

export function useSetAppointmentStatus() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ id, status }: { id: ID; status: AppointmentStatus }) => api.setAppointmentStatus(id, status), onSuccess: invalidate });
}

export function useRateAppointment() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ id, rating }: { id: ID; rating: number | null }) => api.rateAppointment(id, rating), onSuccess: invalidate });
}
