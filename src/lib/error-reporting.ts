/**
 * Browser error reporting (Prompt 04). Sends uncaught errors to the Django API (`/api/v1/client-errors/`)
 * so they appear in the server logs and alerts. Django mode only — the mock demo reports nothing.
 *
 * Privacy: only the page *path* is sent (no query string or fragment, which can hold ids or tokens),
 * messages are truncated, and at most 10 reports are sent per page load.
 */
import { API_MODE } from "@/lib/api/http";

export interface ClientErrorReport {
  kind: "error" | "unhandledrejection" | "render";
  message: string;
  url: string;
  source: string;
  release: string;
}

const MAX_PER_LOAD = 10;
let sent = 0;
const seen = new Set<string>();

/** Strip query/fragment and personal-looking content; pure, so it can be unit-tested. */
export function buildReport(kind: ClientErrorReport["kind"], error: unknown, href: string, source = ""): ClientErrorReport {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : typeof error === "string" ? error : "Unknown error";
  let path = "/";
  try {
    path = new URL(href, "http://x").pathname;
  } catch {
    /* keep "/" */
  }
  const clean = (s: string, n: number) =>
    s
      .replace(/[?#].*$/u, "")
      .replace(/\+?\d[\d\s-]{7,}\d/gu, "[number]") // phone-like digit runs
      .replace(/[\w.+-]+@[\w-]+\.[\w.]+/gu, "[email]")
      .slice(0, n);
  return {
    kind,
    message: clean(raw, 300),
    url: path.slice(0, 200),
    source: clean(source, 200),
    release: (process.env.NEXT_PUBLIC_RELEASE ?? "dev").slice(0, 40),
  };
}

export function reportError(kind: ClientErrorReport["kind"], error: unknown, source = "") {
  if (API_MODE !== "django" || typeof window === "undefined" || sent >= MAX_PER_LOAD) return;
  const report = buildReport(kind, error, window.location.href, source);
  const key = `${report.kind}|${report.message}|${report.url}`;
  if (seen.has(key)) return;
  seen.add(key);
  sent += 1;
  const body = JSON.stringify(report);
  try {
    if (navigator.sendBeacon?.("/api/v1/client-errors/", new Blob([body], { type: "application/json" }))) return;
  } catch {
    /* fall through */
  }
  void fetch("/api/v1/client-errors/", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
}

/** Global listeners; returns a cleanup function. */
export function installErrorReporting(): () => void {
  if (API_MODE !== "django" || typeof window === "undefined") return () => undefined;
  const onError = (e: ErrorEvent) => reportError("error", e.error ?? e.message, e.filename ? `${e.filename}:${e.lineno}` : "");
  const onRejection = (e: PromiseRejectionEvent) => reportError("unhandledrejection", e.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
