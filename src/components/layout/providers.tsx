"use client";

import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider, useTheme } from "next-themes";
import { DirectionProvider } from "@radix-ui/react-direction";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/primitives";
import { useI18n } from "@/i18n";
import { installErrorReporting } from "@/lib/error-reporting";

function useMounted() {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  return mounted;
}

function LocaleSync() {
  const { locale, dir } = useI18n();
  React.useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);
  return null;
}

function ErrorReporting() {
  React.useEffect(() => installErrorReporting(), []);
  return null;
}

function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  const { dir } = useI18n();
  return (
    <Toaster
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      position={dir === "rtl" ? "bottom-left" : "bottom-right"}
      dir={dir}
      toastOptions={{ classNames: { toast: "!rounded-lg !border-border !shadow-pop !text-[13px] !font-sans" } }}
    />
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 } } }),
  );
  const mounted = useMounted();
  const { dir } = useI18n();

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={client}>
        <DirectionProvider dir={dir}>
          <TooltipProvider delayDuration={300}>
            <LocaleSync />
            <ErrorReporting />
            {/* The demo runs entirely on client-side data (localStorage), so render after mount to avoid hydration mismatches */}
            {mounted ? children : <BootScreen />}
            <ThemedToaster />
          </TooltipProvider>
        </DirectionProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

function BootScreen() {
  return (
    <div className="grid h-dvh place-items-center">
      <div className="flex items-center gap-2 text-muted-foreground">
        <span className="size-2 animate-pulse-soft rounded-full bg-primary" />
        <span className="text-[13px]">MedMind AI</span>
      </div>
    </div>
  );
}
