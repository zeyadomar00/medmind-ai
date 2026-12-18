"use client"; // Error boundaries must be Client Components

import * as React from "react";
import { ErrorState } from "@/components/shared/states";
import { reportError } from "@/lib/error-reporting";

/** A page crashed while rendering: show the standard error state, report it, let the user retry. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  React.useEffect(() => {
    reportError("render", error);
  }, [error]);
  return <ErrorState onRetry={retry} className="m-6" />;
}
