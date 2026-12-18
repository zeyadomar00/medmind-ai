/**
 * HTTP client for the Django REST API (used when NEXT_PUBLIC_API_MODE=django).
 *
 * Requests go to /api/* on the same origin; next.config.ts proxies them to
 * Django, so session + CSRF cookies just work without CORS.
 */
const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "/api";

export const API_MODE: "mock" | "django" = process.env.NEXT_PUBLIC_API_MODE === "django" ? "django" : "mock";

type Params = Record<string, unknown> | object | undefined;

/** Error carrying the server's machine code (e.g. "conflict", "invalid_credentials") as `message`. */
export class ApiError extends Error {
  constructor(
    public code: string,
    public status: number,
    public detail?: unknown,
  ) {
    super(code);
  }
}

function toQuery(params: Params) {
  if (!params) return "";
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) v.forEach((x) => usp.append(k, String(x)));
    else if (typeof v === "object") usp.set(k, JSON.stringify(v));
    else usp.set(k, String(v));
  }
  const s = usp.toString();
  return s ? `?${s}` : "";
}

function readCookie(name: string) {
  if (typeof document === "undefined") return null;
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

let csrfReady: Promise<void> | null = null;
async function ensureCsrf() {
  if (readCookie("csrftoken")) return;
  csrfReady ??= fetch(`${BASE_URL}/auth/csrf/`, { credentials: "include" }).then(() => undefined);
  await csrfReady;
}

async function request<T>(method: string, path: string, body?: unknown, params?: Params): Promise<T> {
  const unsafe = method !== "GET";
  if (unsafe) await ensureCsrf();
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  const token = readCookie("csrftoken");
  if (unsafe && token) headers["X-CSRFToken"] = token;

  const res = await fetch(`${BASE_URL}${path}${toQuery(params)}`, {
    method,
    headers,
    credentials: "include",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.assign(`/login?next=${next}`);
  }
  if (!res.ok) {
    let data: { code?: string; detail?: unknown } = {};
    try {
      data = await res.json();
    } catch {
      /* non-JSON error page */
    }
    throw new ApiError(data.code ?? `http_${res.status}`, res.status, data.detail);
  }
  return (await res.json()) as T;
}

export const http = {
  get: <T,>(path: string, params?: Params) => request<T>("GET", path, undefined, params),
  post: <T,>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  patch: <T,>(path: string, body?: unknown) => request<T>("PATCH", path, body),
  delete: <T,>(path: string, body?: unknown) => request<T>("DELETE", path, body),
};
