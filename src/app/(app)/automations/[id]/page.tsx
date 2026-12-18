"use client";

import { Suspense, use } from "react";
import { AutomationBuilder } from "@/features/automations/builder";

export default function AutomationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <AutomationBuilder id={id} />
    </Suspense>
  );
}
