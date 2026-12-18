/**
 * In-browser demo database.
 * - Generated deterministically on first load
 * - Persisted to localStorage
 * - Time-shifted on later days so the demo never looks stale
 */
import type { Database } from "@/types";
import { DB_VERSION, generateDatabase } from "@/mock-data/generate";

const STORAGE_KEY = "medmind.db";
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const DAY = 86_400_000;

let db: Database | null = null;

/** Scheduled times keep their clock time (shifted by whole days) so slots stay on the half hour */
const SCHEDULED_KEYS = new Set(["startAt", "dueAt", "followUpAt", "scheduledAt"]);
/** Never shifted */
const FIXED_KEYS = new Set(["birthDate"]);

/**
 * History (messages, activities, created/completed timestamps…) moves by the exact
 * elapsed time so "5 min ago" stays "5 min ago" and nothing lands in the future;
 * scheduled items move by whole days.
 */
function shiftDates<T>(value: T, exactMs: number, dayMs: number, key = ""): T {
  if (typeof value === "string") {
    if (!ISO_RE.test(value) || FIXED_KEYS.has(key)) return value;
    const delta = SCHEDULED_KEYS.has(key) ? dayMs : exactMs;
    return new Date(new Date(value).getTime() + delta).toISOString() as T;
  }
  if (Array.isArray(value)) return value.map((v) => shiftDates(v, exactMs, dayMs, key)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = shiftDates(v, exactMs, dayMs, k);
    return out as T;
  }
  return value;
}

function startOfDay(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function load(): Database {
  if (typeof window === "undefined") return generateDatabase();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Database;
      if (parsed.version === DB_VERSION) {
        // On a later day, move the data forward so relative dates stay fresh
        const generated = new Date(parsed.generatedAt).getTime();
        const deltaDays = Math.round((startOfDay(Date.now()) - startOfDay(generated)) / DAY);
        // Untouched demo → regenerate for today (keeps weekday patterns exact, e.g. closed Fridays)
        if (deltaDays !== 0 && !parsed.modified) {
          const fresh = generateDatabase();
          persist(fresh);
          return fresh;
        }
        if (deltaDays !== 0) {
          const shifted = shiftDates(parsed, Math.max(0, Date.now() - generated), deltaDays * DAY);
          // Visits that already happened can't sit later today — keep their clock time, one day earlier
          const now = Date.now();
          for (const a of shifted.appointments) {
            if (["completed", "no_show", "arrived", "in_progress"].includes(a.status) && new Date(a.startAt).getTime() > now) {
              a.startAt = new Date(new Date(a.startAt).getTime() - DAY).toISOString();
            }
          }
          persist(shifted);
          return shifted;
        }
        return parsed;
      }
    }
  } catch {
    /* corrupted storage → regenerate */
  }
  const fresh = generateDatabase();
  persist(fresh);
  return fresh;
}

function persist(data: Database) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* storage full / blocked — demo keeps working in memory */
  }
}

export function getDb(): Database {
  if (!db) db = load();
  return db;
}

/** Apply a mutation and persist */
export function mutate<R>(fn: (draft: Database) => R): R {
  const current = getDb();
  const result = fn(current);
  current.modified = true;
  persist(current);
  return result;
}

export function resetDb(): Database {
  db = generateDatabase();
  persist(db);
  return db;
}

let seq = 0;
export function newId(prefix: string) {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}${seq.toString(36)}`;
}

/** Simulated network latency */
export function delay<T>(value: T, ms = 220 + Math.random() * 260): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), ms));
}
