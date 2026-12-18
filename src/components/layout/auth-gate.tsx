"use client";

import { useQuery } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api/http";
import { ErrorState } from "@/components/shared/states";
import { LogoMark } from "./logo";

/**
 * In Django mode, the app only renders for a signed-in staff member.
 * (401s are redirected to /login by the HTTP client.) Mock mode skips this.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  if (api.API_MODE === "mock") return <>{children}</>;
  return <DjangoGate>{children}</DjangoGate>;
}

function DjangoGate({ children }: { children: React.ReactNode }) {
  const me = useQuery({ queryKey: ["auth", "me"], queryFn: api.getMe, retry: false, staleTime: 5 * 60_000 });
  if (me.data) return <>{children}</>;
  if (me.isError && !(me.error instanceof ApiError && me.error.status === 401)) {
    return (
      <div className="grid min-h-dvh place-items-center bg-background">
        <ErrorState onRetry={() => me.refetch()} />
      </div>
    );
  }
  return (
    <div className="grid min-h-dvh place-items-center bg-background">
      <LogoMark size={40} className="animate-pulse" />
    </div>
  );
}
