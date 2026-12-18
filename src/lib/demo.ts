/**
 * Demo-only UI (demo account shortcuts, "reset demo data") is shown only where the deployment says
 * demo data is allowed (`GET /api/v1/app/config/` → `demo`). In a customer deployment that is always
 * false (MEDMIND_ALLOW_DEMO_DATA=0, enforced by preflight), so nothing from the demo appears there.
 */
export type ApiMode = "mock" | "django";

/** Mock: anyone can reset the in-browser demo. Django: only owners/managers, and only in a demo deployment (the API enforces it too). */
export function canResetDemo(role: string | undefined, demo: boolean, mode: ApiMode): boolean {
  if (!demo) return false;
  return mode === "mock" || role === "owner" || role === "manager";
}
