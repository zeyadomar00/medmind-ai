"use client";

import { Suspense } from "react";
import { PipelineView } from "@/features/pipeline/pipeline-view";

export default function PipelinePage() {
  return (
    <Suspense>
      <PipelineView />
    </Suspense>
  );
}
