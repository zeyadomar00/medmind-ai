"use client";

import { use } from "react";
import { CampaignPage } from "@/features/campaigns/campaign-editor";

export default function CampaignDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <CampaignPage id={id} />;
}
