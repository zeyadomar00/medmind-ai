"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { KeyRound, Languages, Loader2 } from "lucide-react";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api/http";
import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/display";
import { Input, Label } from "@/components/ui/primitives";
import { LogoMark } from "@/components/layout/logo";

/**
 * /reset-password            → ask for a reset link (always the same answer: no account enumeration)
 * /reset-password?uid&token  → choose a new password (link from the e-mail; also used for invites)
 */
export function ResetPasswordView() {
  const { t, locale, setLocale } = useI18n();
  const params = useSearchParams();
  const uid = params.get("uid");
  const token = params.get("token");
  const isMock = api.API_MODE === "mock";

  return (
    <div className="relative grid min-h-dvh place-items-center bg-background px-4 py-10">
      <Button variant="ghost" size="sm" className="absolute end-4 top-4" onClick={() => setLocale(locale === "ar" ? "en" : "ar")}>
        <Languages /> {locale === "ar" ? "English" : "العربية"}
      </Button>
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex flex-col items-center text-center">
          <LogoMark size={44} />
          <h1 className="mt-4 text-[22px] font-bold tracking-[-0.02em]">{t("auth.resetTitle")}</h1>
        </div>
        <Card className="p-6">{isMock ? <p className="text-center text-[13px] text-muted-foreground">{t("auth.mockMode")}</p> : uid && token ? <SetPassword uid={uid} token={token} /> : <RequestLink />}</Card>
        <div className="mt-4 text-center">
          <Link href="/login" className="text-[12.5px] font-medium text-primary hover:underline">
            {t("auth.backToLogin")}
          </Link>
        </div>
      </div>
    </div>
  );
}

function Message({ tone, children }: { tone: "ok" | "error"; children: React.ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={tone === "error" ? "rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] font-medium text-danger" : "rounded-lg bg-success-soft px-3 py-2 text-[12.5px] font-medium text-success"}>
      {children}
    </p>
  );
}

function RequestLink() {
  const { t } = useI18n();
  const [email, setEmail] = React.useState("");
  const [state, setState] = React.useState<"idle" | "busy" | "sent" | "error">("idle");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("busy");
    try {
      await api.requestPasswordReset(email);
      setState("sent");
    } catch {
      setState("error");
    }
  };
  if (state === "sent") return <Message tone="ok">{t("auth.resetSent")}</Message>;
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-[13px] text-muted-foreground">{t("auth.resetHint")}</p>
      <div className="space-y-1.5">
        <Label htmlFor="email">{t("auth.email")}</Label>
        <Input id="email" type="email" dir="ltr" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} required />
      </div>
      {state === "error" && <Message tone="error">{t("auth.unreachable")}</Message>}
      <Button type="submit" variant="primary" className="w-full" disabled={state === "busy" || !email}>
        {state === "busy" ? <Loader2 className="animate-spin" /> : <KeyRound />}
        {t("auth.resetSend")}
      </Button>
    </form>
  );
}

function SetPassword({ uid, token }: { uid: string; token: string }) {
  const { t } = useI18n();
  const [pw, setPw] = React.useState("");
  const [pw2, setPw2] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw !== pw2) return setError(t("auth.mismatch"));
    setBusy(true);
    setError(null);
    try {
      await api.confirmPasswordReset(uid, token, pw);
      setDone(true);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      // weak_password: the server explains which rule failed (Django's validators)
      setError(code === "invalid_token" ? t("auth.badLink") : code === "weak_password" && err instanceof ApiError && typeof err.detail === "string" ? err.detail : t("auth.unreachable"));
    } finally {
      setBusy(false);
    }
  };
  if (done) return <Message tone="ok">{t("auth.resetDone")}</Message>;
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="pw">{t("auth.newPassword")}</Label>
        <Input id="pw" type="password" dir="ltr" autoComplete="new-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} required />
        <p className="text-[11.5px] text-subtle-foreground">{t("auth.passwordRules")}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pw2">{t("auth.confirmPassword")}</Label>
        <Input id="pw2" type="password" dir="ltr" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required />
      </div>
      {error && <Message tone="error">{error}</Message>}
      <Button type="submit" variant="primary" className="w-full" disabled={busy || pw.length < 10 || !pw2}>
        {busy ? <Loader2 className="animate-spin" /> : <KeyRound />}
        {t("auth.setPassword")}
      </Button>
    </form>
  );
}
