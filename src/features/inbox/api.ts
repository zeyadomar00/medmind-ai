"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { Channel, ID, Priority } from "@/types";
import type { InboxView } from "@/types/api";
import { useInvalidateAll } from "@/hooks/queries";
import { useUi } from "@/stores/ui";

export function useConversations(q: { view: InboxView; channel?: Channel; search?: string }) {
  const branchId = useUi((s) => s.branchId);
  const query = { ...q, branchId };
  return useQuery({ queryKey: ["conversations", "list", query], queryFn: () => api.getConversations(query), placeholderData: keepPreviousData });
}

export function useInboxCounts(channel?: Channel) {
  const branchId = useUi((s) => s.branchId);
  return useQuery({ queryKey: ["conversations", "counts", branchId, channel], queryFn: () => api.getInboxCounts({ branchId, channel }) });
}

export function useConversation(id: ID | null) {
  return useQuery({ queryKey: ["conversations", "detail", id], queryFn: () => api.getConversationById(id!), enabled: !!id });
}

export function useReplyTemplates() {
  return useQuery({ queryKey: ["reference", "templates"], queryFn: api.getReplyTemplates, staleTime: Infinity });
}

export function useSendMessage() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, body, kind, aiAssisted }: { id: ID; body: string; kind: "message" | "note"; aiAssisted?: boolean }) => api.sendMessage(id, { body, kind, aiAssisted }),
    onSuccess: invalidate,
  });
}

export function useAssignConversation() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ id, staffId }: { id: ID; staffId: ID | null }) => api.assignConversation(id, staffId), onSuccess: invalidate });
}

export function useResolveConversation() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ id, resolved }: { id: ID; resolved: boolean }) => api.resolveConversation(id, resolved), onSuccess: invalidate });
}

export function useSetConversationPriority() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: ({ id, priority }: { id: ID; priority: Priority }) => api.setConversationPriority(id, priority), onSuccess: invalidate });
}

export function useMarkRead() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (id: ID) => api.markConversationRead(id), onSuccess: invalidate });
}

export function useDismissAiDraft() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: (id: ID) => api.dismissAiDraft(id), onSuccess: invalidate });
}
