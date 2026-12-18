"use client";

import { Suspense } from "react";
import { LeadsView } from "@/features/leads/leads-view";

export default function LeadsPage() {
  return (
    <Suspense>
      <LeadsView />
    </Suspense>
  );
}
