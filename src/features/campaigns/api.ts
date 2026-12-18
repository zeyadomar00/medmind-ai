"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { Campaign, ID } from "@/types";
import type { CampaignInput, RecipientStatus } from "@/types/api";
import { useInvalidateAll } from "@/hooks/queries";

export const useCampaigns = () => useQuery({ queryKey: ["campaigns", "list"], queryFn: api.getCampaigns });
export const useCampaign = (id: ID | null) => useQuery({ queryKey: ["campaigns", "one", id], queryFn: () => api.getCampaign(id!), enabled: !!id });

export function useAudiencePreview(input: (Pick<Campaign, "audience" | "channel"> & { extraPatientIds?: ID[] }) | null) {
  return useQuery({ queryKey: ["campaigns", "audience", input], queryFn: () => api.previewAudience(input!), enabled: !!input, placeholderData: keepPreviousData });
}

export function useCampaignRecipients(id: ID, q: { status?: RecipientStatus; page?: number }) {
  return useQuery({ queryKey: ["campaigns", "recipients", id, q], queryFn: () => api.getCampaignRecipients(id, { ...q, pageSize: 20 }), placeholderData: keepPreviousData });
}

export function useSaveCampaign() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, input }: { id?: ID; input: Partial<CampaignInput> }) => (id ? api.updateCampaign(id, input) : api.createCampaign(input as CampaignInput)),
    onSuccess: invalidate,
  });
}

export function useSendCampaign() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (id: ID) => api.sendCampaign(id), onSuccess: invalidate });
}

export function useDeleteCampaign() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (id: ID) => api.deleteCampaign(id), onSuccess: invalidate });
}
