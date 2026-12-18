"use client";

import { Suspense } from "react";
import { InboxView } from "@/features/inbox/inbox-view";

export default function InboxPage() {
  return (
    <Suspense>
      <InboxView />
    </Suspense>
  );
}
