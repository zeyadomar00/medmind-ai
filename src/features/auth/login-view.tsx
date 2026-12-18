"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Languages, Loader2, LogIn } from "lucide-react";
import * as api from "@/lib/api";
import { useDemoMode } from "@/hooks/queries";
import { ApiError } from "@/lib/api/http";
import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/display";
import { Input, Label } from "@/components/ui/primitives";
import { LogoMark } from "@/components/layout/logo";

/** Staff accounts created by `manage.py seed_demo` (one per role). Shown only where demo data is allowed. */
const DEMO_ACCOUNTS = [
  { email: "hesham.fawzy@cmc-eg.com", role: "owner" },
  { email: "omar.khaled@cmc-eg.com", role: "manager" },
  { email: "salma.tarek@cmc-eg.com", role: "receptionist" },
  { email: "rana.essam@cmc-eg.com", role: "coordinator" },
  { email: "ahmed.hassan@cmc-eg.com", role: "doctor" },
] as const;

export function LoginView() {
  const { t, locale, setLocale } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const next = params.get("next");
  const target = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const isMock = api.API_MODE === "mock";
  const demo = useDemoMode();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(email, password);
      qc.clear(); // nothing cached from another account
      router.replace(target);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(code === "invalid_credentials" ? t("auth.invalid") : code === "too_many_attempts" || code === "throttled" ? t("auth.locked") : t("auth.unreachable"));
      setBusy(false);
    }
  };

  return (
    <div className="relative grid min-h-dvh place-items-center bg-background px-4 py-10">
      <Button variant="ghost" size="sm" className="absolute end-4 top-4" onClick={() => setLocale(locale === "ar" ? "en" : "ar")}>
        <Languages /> {locale === "ar" ? "English" : "العربية"}
      </Button>
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex flex-col items-center text-center">
          <LogoMark size={44} />
          <h1 className="mt-4 text-[22px] font-bold tracking-[-0.02em]">{t("auth.title")}</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">{t("auth.subtitle")}</p>
        </div>
        <Card className="p-6">
          {isMock ? (
            <div className="space-y-4 text-center">
              <p className="text-[13px] text-muted-foreground">{t("auth.mockMode")}</p>
              <Button variant="primary" className="w-full" asChild>
                <Link href="/dashboard">{t("auth.continue")}</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="email">{t("auth.email")}</Label>
                <Input id="email" type="email" dir="ltr" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password">{t("auth.password")}</Label>
                <Input id="password" type="password" dir="ltr" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
              {error && (
                <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] font-medium text-danger">
                  {error}
                </p>
              )}
              <Button type="submit" variant="primary" className="w-full" disabled={busy || !email || !password}>
                {busy ? <Loader2 className="animate-spin" /> : <LogIn className="rtl:-scale-x-100" />}
                {busy ? t("auth.signingIn") : t("auth.submit")}
              </Button>
              <div className="text-center">
                <Link href="/reset-password" className="text-[12.5px] font-medium text-primary hover:underline">
                  {t("auth.forgot")}
                </Link>
              </div>
            </form>
          )}
        </Card>
        {!isMock && demo && (
          <div className="mt-5 rounded-xl border border-dashed border-border-strong p-4">
            <div className="text-[12px] font-semibold text-muted-foreground">{t("auth.demoAccounts")}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {DEMO_ACCOUNTS.map((a) => (
                <button
                  key={a.email}
                  type="button"
                  onClick={() => setEmail(a.email)}
                  className="rounded-md border border-border bg-card px-2 py-1 text-[11.5px] font-medium hover:bg-accent"
                  title={a.email}
                >
                  {t(`roles.${a.role}`)}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11.5px] text-subtle-foreground">{t("auth.demoHint")}</p>
          </div>
        )}
      </div>
    </div>
  );
}
