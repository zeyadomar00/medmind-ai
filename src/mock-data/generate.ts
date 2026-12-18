/**
 * Deterministic demo dataset generator.
 *
 * Everything is generated relative to `now`, so the demo always looks
 * current. A seeded PRNG keeps the dataset stable across resets.
 */
import type {
  Activity,
  Appointment,
  AppointmentStatus,
  Channel,
  Conversation,
  ConversationState,
  Database,
  Lead,
  LeadSource,
  LocalizedText,
  LostReason,
  Message,
  Note,
  Patient,
  PatientDocument,
  PipelineStage,
  Priority,
  Service,
  Staff,
  Task,
  TaskCategory,
} from "@/types";
import {
  BRANCHES,
  CITIES,
  CURRENT_USER_ID,
  DOC_POOL,
  FAMILY,
  FEATURED_PATIENTS,
  FEMALE_FIRST,
  MALE_FIRST,
  NOTE_POOL,
  SCRIPTS,
  SERVICES,
  SERVICE_DEMAND,
  STAFF,
  TAG_POOL,
  type ConversationScript,
} from "./seeds";
import { seedAutomations } from "./automations";
import { seedCampaigns } from "./campaigns";

export const DB_VERSION = 18;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/* ---------------- PRNG helpers ---------------- */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDatabase(nowInput: Date = new Date()): Database {
  const rng = mulberry32(20261118);
  const now = nowInput.getTime();
  const todayStart = new Date(nowInput);
  todayStart.setHours(0, 0, 0, 0);
  const today0 = todayStart.getTime();

  const rand = (min: number, max: number) => min + rng() * (max - min);
  const int = (min: number, max: number) => Math.floor(rand(min, max + 1));
  const chance = (p: number) => rng() < p;
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];
  const weighted = <K extends string>(weights: Partial<Record<K, number>>): K => {
    const entries = Object.entries(weights) as [K, number][];
    const total = entries.reduce((s, [, w]) => s + w, 0);
    let r = rng() * total;
    for (const [k, w] of entries) {
      r -= w;
      if (r <= 0) return k;
    }
    return entries[entries.length - 1][0];
  };
  const counters: Record<string, number> = {};
  const id = (prefix: string) => {
    counters[prefix] = (counters[prefix] ?? 0) + 1;
    return `${prefix}_${(1000 + counters[prefix]).toString(36)}`;
  };
  const iso = (t: number) => new Date(t).toISOString();
  const dayAt = (dayStart: number, hour: number, minute = 0) => dayStart + hour * HOUR + minute * MIN;
  const startOfDay = (t: number) => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };

  const services = SERVICES;
  const serviceById = new Map(services.map((s) => [s.id, s]));
  const doctors = STAFF.filter((s) => s.role === "doctor");
  const doctorsFor = (svc: Service) => doctors.filter((d) => d.specialty === svc.specialty);
  const frontDesk = STAFF.filter((s) => s.role === "receptionist" || s.role === "coordinator");
  const receptionistFor = (branchId: string) =>
    STAFF.find((s) => s.role === "receptionist" && s.branchId === branchId) ?? STAFF[2];

  /* ---------------- phone / identity ---------------- */
  const usedPhones = new Set<string>();
  const phone = () => {
    let p = "";
    do {
      p = `+20${pick(["10", "11", "12", "15"])}${String(int(10_000_000, 99_999_999))}`;
    } while (usedPhones.has(p));
    usedPhones.add(p);
    return p;
  };
  const email = (first: LocalizedText, last: LocalizedText) =>
    `${first.en.toLowerCase()}.${last.en.toLowerCase().replace(/[^a-z]/g, "")}${int(1, 99)}@${pick(["gmail.com", "gmail.com", "yahoo.com", "hotmail.com", "outlook.com"])}`;
  const fullName = (first: LocalizedText, last: LocalizedText): LocalizedText => ({
    en: `${first.en} ${last.en}`,
    ar: `${first.ar} ${last.ar}`,
  });
  const randomPerson = (gender: "male" | "female") => {
    const first = pick(gender === "male" ? MALE_FIRST : FEMALE_FIRST);
    const last = pick(FAMILY);
    return { first, last };
  };

  /* ---------------- scheduling registry (no double booking) ---------------- */
  const booked = new Map<string, [number, number][]>();
  const isFree = (doctorId: string, start: number, dur: number) => {
    const key = `${doctorId}|${startOfDay(start)}`;
    const list = booked.get(key) ?? [];
    return !list.some(([s, e]) => start < e && start + dur * MIN > s);
  };
  const reserve = (doctorId: string, start: number, dur: number) => {
    const key = `${doctorId}|${startOfDay(start)}`;
    const list = booked.get(key) ?? [];
    list.push([start, start + dur * MIN]);
    booked.set(key, list);
  };
  const findSlot = (doctorId: string, dayStart: number, dur: number, opts?: { after?: number; before?: number }) => {
    // Sat–Thu 10:00–22:00; Friday is an evening clinic from 14:00
    const firstSlot = new Date(dayStart).getDay() === 5 ? 8 : 0;
    for (let attempt = 0; attempt < 24; attempt++) {
      const slotIdx = int(firstSlot, 21); // 10:00 (14:00 Fri) -> 20:30
      const start = dayAt(dayStart, 10, slotIdx * 30);
      if (start + dur * MIN > dayAt(dayStart, 21)) continue;
      if (opts?.after && start < opts.after) continue;
      if (opts?.before && start > opts.before) continue;
      if (isFree(doctorId, start, dur)) return start;
    }
    return null;
  };

  /* ================================================================ */
  /* LEADS                                                            */
  /* ================================================================ */
  const leads: Lead[] = [];
  const SALES_POOL = frontDesk.map((s) => s.id);

  const stageForAge = (ageDays: number): { stage: PipelineStage; lost: boolean } => {
    let key: string;
    if (ageDays < 1.5) key = weighted({ new: 72, contacted: 28 });
    else if (ageDays < 7) key = weighted({ new: 12, contacted: 26, qualified: 24, booking_requested: 16, booked: 14, lost: 8 });
    else if (ageDays < 21) key = weighted({ contacted: 8, qualified: 12, booking_requested: 8, booked: 12, converted: 36, lost: 24 });
    else key = weighted({ contacted: 5, qualified: 4, converted: 48, lost: 43 });
    if (key === "lost") {
      const reached = weighted<PipelineStage>({ new: 15, contacted: 40, qualified: 30, booking_requested: 15, booked: 0, converted: 0 });
      return { stage: reached, lost: true };
    }
    return { stage: key as PipelineStage, lost: false };
  };

  const makeLead = (opts: {
    created: number;
    first?: LocalizedText;
    last?: LocalizedText;
    gender?: "male" | "female";
    forceConverted?: boolean;
    source?: LeadSource;
    serviceId?: string;
  }): Lead => {
    const daysAgo = (now - opts.created) / DAY;
    const recency = 1 - Math.min(daysAgo, 180) / 180;
    const source =
      opts.source ??
      weighted<LeadSource>({
        whatsapp: 26 + 18 * recency,
        instagram: 20,
        facebook: 15 - 4 * recency,
        google: 12,
        website: 9,
        referral: 8,
        walk_in: 5,
      });
    const serviceId = opts.serviceId ?? weighted(SERVICE_DEMAND);
    const svc = serviceById.get(serviceId)!;
    const gender = opts.gender ?? (svc.specialty === "dermatology" ? (chance(0.78) ? "female" : "male") : chance(0.5) ? "female" : "male");
    const person = opts.first && opts.last ? { first: opts.first, last: opts.last } : randomPerson(gender);
    const doctor = pick(doctorsFor(svc));

    let { stage, lost } = opts.forceConverted ? { stage: "converted" as PipelineStage, lost: false } : stageForAge(daysAgo);
    // Source quality: referrals & WhatsApp convert better; Facebook worse.
    if (!opts.forceConverted) {
      if (stage === "converted" && source === "facebook" && chance(0.45)) { lost = true; stage = "qualified"; }
      if (lost && (source === "referral" || source === "whatsapp") && daysAgo > 7 && chance(0.4)) { lost = false; stage = "converted"; }
    }

    const assignedTo = stage === "new" && chance(0.4) ? null : chance(0.6) ? receptionistFor(doctor.branchId).id : pick(SALES_POOL);
    let convertedAt: number | null = null;
    if (stage === "converted") {
      convertedAt = Math.min(opts.created + rand(1.2, 12) * DAY, now - 3 * HOUR);
    }
    let lastContact: number | null = null;
    if (stage === "new") lastContact = chance(0.35) ? opts.created + int(3, 50) * MIN : null;
    else if (lost) lastContact = opts.created + rand(0.2, Math.max(0.5, Math.min(daysAgo, 14))) * DAY;
    else if (convertedAt) lastContact = convertedAt - rand(0.5, 2) * DAY;
    // ~1 in 5 mid-funnel leads has gone quiet for a while (feeds "stale leads")
    else if ((stage === "contacted" || stage === "qualified") && daysAgo >= 7 && chance(0.22)) lastContact = now - rand(5.5, Math.min(daysAgo - 1, 12)) * DAY;
    else lastContact = now - rand(0.05, Math.min(daysAgo, 4)) * DAY;
    if (lastContact) lastContact = Math.min(Math.max(lastContact, opts.created + 5 * MIN), now - 10 * MIN);

    const active = !lost && stage !== "converted" && stage !== "booked";
    let followUp = active ? dayAt(today0 + int(-3, 4) * DAY, pick([10, 11, 12, 14, 16, 18])) : null;
    // A follow-up can't predate the lead itself
    if (followUp !== null && followUp < opts.created + 2 * 60 * MIN) followUp = opts.created + int(2, 6) * 60 * MIN;

    const highValue = ["sv_implant", "sv_aligners", "sv_filler", "sv_botox"].includes(serviceId);
    const priority: Priority = highValue
      ? weighted<Priority>({ high: 55, medium: 30, urgent: 10, low: 5 })
      : weighted<Priority>({ medium: 50, low: 30, high: 15, urgent: 5 });

    const stageChanged = convertedAt ?? (lost ? (lastContact ?? opts.created) + rand(1, 5) * DAY : lastContact ?? opts.created);

    const tags: string[] = [];
    if (chance(0.35)) tags.push(pick(["Needs reminders", "Prefers mornings", "Corporate", "Returning", "Anxious patient"]));
    if (source === "referral") tags.push("Referral");
    if (highValue && chance(0.3)) tags.push("High value");

    return {
      id: id("ld"),
      name: fullName(person.first, person.last),
      phone: phone(),
      email: chance(0.55) ? email(person.first, person.last) : undefined,
      gender,
      source,
      serviceId,
      branchId: doctor.branchId,
      stage,
      status: lost ? "lost" : "open",
      lostReason: lost ? weighted<LostReason>({ availability: 34, no_response: 30, competitor: 14, timing: 14, not_interested: 8 }) : undefined,
      priority,
      tags: Array.from(new Set(tags)),
      assignedTo,
      patientId: null,
      createdAt: iso(opts.created),
      lastContactAt: lastContact ? iso(lastContact) : null,
      followUpAt: followUp ? iso(followUp) : null,
      convertedAt: convertedAt ? iso(convertedAt) : null,
      stageChangedAt: iso(stageChanged > now - 5 * MIN ? Math.max(opts.created + 10 * MIN, now - rand(0.5, 30) * HOUR) : stageChanged),
    };
  };

  // Featured leads (always converted, rich history)
  const featuredLeadIds: string[] = [];
  FEATURED_PATIENTS.forEach((fp, i) => {
    const created = today0 - (165 - i * 22) * DAY + int(10, 20) * HOUR;
    const svcId = ["sv_implant", "sv_botox", "sv_physio", "sv_laser", "sv_whitening"][i];
    const lead = makeLead({ created, first: fp.first, last: fp.last, gender: fp.gender, forceConverted: true, serviceId: svcId, source: (["whatsapp", "instagram", "referral", "instagram", "whatsapp"] as LeadSource[])[i] });
    lead.tags = [["VIP", "Needs reminders"], ["Returning"], ["Referral", "Prefers mornings"], ["Family plan"], ["Anxious patient"]][i];
    leads.push(lead);
    featuredLeadIds.push(lead.id);
  });

  const N_LEADS = 175;
  for (let i = 0; i < N_LEADS; i++) {
    const daysAgo = chance(0.45) ? rand(0, 180) : 180 * (1 - Math.sqrt(rng()));
    let created = startOfDay(now - daysAgo * DAY) + int(9, 22) * HOUR + int(0, 59) * MIN;
    if (created > now) created = now - int(15, 240) * MIN;
    leads.push(makeLead({ created }));
  }
  // A handful of brand-new leads from the last few hours
  for (let i = 0; i < 6; i++) {
    const created = now - int(10, 300) * MIN;
    leads.push(makeLead({ created }));
  }
  leads.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  /* ================================================================ */
  /* PATIENTS                                                         */
  /* ================================================================ */
  const patients: Patient[] = [];
  let patientSeq = 10240;
  const newPatient = (p: Omit<Patient, "id" | "code" | "status" | "city" | "birthDate"> & { birthDate?: string }): Patient => {
    const patient: Patient = {
      id: id("pt"),
      code: `CMC-${patientSeq++}`,
      status: "active",
      city: pick(CITIES),
      birthDate: iso(new Date(int(1958, 2008), int(0, 11), int(1, 28)).getTime()),
      ...p,
    };
    patients.push(patient);
    return patient;
  };

  // Patients converted from leads (and booked leads → new patient record)
  for (const lead of leads) {
    if (lead.status === "lost") continue;
    if (lead.stage !== "converted" && lead.stage !== "booked") continue;
    const createdAt = lead.convertedAt ?? lead.stageChangedAt;
    const p = newPatient({
      name: lead.name,
      phone: lead.phone,
      email: lead.email,
      gender: lead.gender,
      tags: lead.tags.filter((t) => t !== "High value"),
      source: lead.source,
      branchId: lead.branchId,
      assignedTo: lead.assignedTo ?? receptionistFor(lead.branchId).id,
      leadId: lead.id,
      createdAt,
    });
    lead.patientId = p.id;
  }
  // Legacy patients (before the analytics window) and recent walk-ins without a lead
  const legacyCount = 42;
  for (let i = 0; i < legacyCount + 12; i++) {
    const legacy = i < legacyCount;
    const gender = chance(0.55) ? "female" : "male";
    const person = randomPerson(gender);
    const created = legacy ? now - rand(190, 620) * DAY : now - rand(3, 175) * DAY;
    const branch = pick(BRANCHES);
    newPatient({
      name: fullName(person.first, person.last),
      phone: phone(),
      email: chance(0.6) ? email(person.first, person.last) : undefined,
      gender,
      tags: chance(0.3) ? [pick(TAG_POOL)] : [],
      source: legacy ? weighted<LeadSource>({ referral: 35, walk_in: 25, google: 15, facebook: 15, website: 10 }) : weighted<LeadSource>({ walk_in: 60, referral: 40 }),
      branchId: branch.id,
      assignedTo: receptionistFor(branch.id).id,
      leadId: null,
      createdAt: iso(startOfDay(created) + int(10, 20) * HOUR),
    });
  }

  /* ================================================================ */
  /* APPOINTMENTS & PATIENT FEEDBACK                                  */
  /* ================================================================ */
  const appointments: Appointment[] = [];
  const leadById = new Map(leads.map((l) => [l.id, l]));

  const pastStatus = (start: number): AppointmentStatus => {
    const dow = new Date(start).getDay();
    const daysAgo = (now - start) / DAY;
    const cancelP = dow === 2 ? 0.17 : 0.07; // Tuesday has more cancellations
    const noShowP = daysAgo < 45 ? 0.09 : 0.045; // no-shows creeping up recently
    const r = rng();
    if (r < cancelP) return "cancelled";
    if (r < cancelP + noShowP) return "no_show";
    return "completed";
  };

  /**
   * Post-visit star ratings. Most patients are happy; one orthopedics clinic has
   * slipped over the last ~6 weeks (longer waits) so the analyst has a real signal.
   */
  const ratingWeights = (doctorId: string, start: number): Record<"1" | "2" | "3" | "4" | "5", number> =>
    doctorId === "dr_mahmoud" && now - start < 45 * DAY
      ? { "5": 28, "4": 30, "3": 22, "2": 12, "1": 8 }
      : { "5": 54, "4": 29, "3": 10, "2": 5, "1": 2 };

  const addAppointment = (p: Patient, svc: Service, start: number, status: AppointmentStatus, doctorId?: string) => {
    const doctor = doctorId ? STAFF.find((s) => s.id === doctorId)! : pick(doctorsFor(svc));
    const appt: Appointment = {
      id: id("ap"),
      patientId: p.id,
      doctorId: doctor.id,
      serviceId: svc.id,
      branchId: doctor.branchId,
      startAt: iso(start),
      durationMin: svc.durationMin,
      status,
    };
    reserve(doctor.id, start, svc.durationMin);
    appointments.push(appt);
    if (status === "completed") {
      // Two draws, always — keeps the PRNG sequence (and the rest of the dataset) stable
      const gaveFeedback = chance(0.68);
      const stars = Number(weighted(ratingWeights(doctor.id, start)));
      if (gaveFeedback) appt.rating = stars;
    }
    return appt;
  };

  const scheduleOnDay = (p: Patient, svc: Service, dayStart: number, status: AppointmentStatus, opts?: { after?: number; before?: number; doctorId?: string }) => {
    const doctorList = opts?.doctorId ? [STAFF.find((s) => s.id === opts.doctorId)!] : doctorsFor(svc);
    for (let tries = 0; tries < 3; tries++) {
      const doctor = pick(doctorList);
      const start = findSlot(doctor.id, dayStart, svc.durationMin, opts);
      if (start !== null) return addAppointment(p, svc, start, status, doctor.id);
    }
    return null;
  };

  const sameSpecialty = (svc: Service) => services.filter((s) => s.specialty === svc.specialty);
  const followUpService = (svc: Service) => (chance(0.6) ? svc : pick(sameSpecialty(svc)));

  for (const p of patients) {
    const lead = p.leadId ? leadById.get(p.leadId) : undefined;
    const primary = lead ? serviceById.get(lead.serviceId)! : pick(services);
    const created = new Date(p.createdAt).getTime();
    const featured = lead && featuredLeadIds.includes(lead.id);

    if (lead && lead.stage === "booked") {
      // Upcoming first appointment
      const day = today0 + int(1, 9) * DAY;
      scheduleOnDay(p, primary, day, chance(0.6) ? "confirmed" : "pending");
      continue;
    }

    let visits: number;
    if (featured) visits = int(5, 8);
    else if (lead) visits = weighted({ "1": 34, "2": 28, "3": 18, "4": 12, "5": 8 }) as unknown as number;
    else visits = int(1, 7);
    visits = Number(visits);

    let cursor = lead ? created : created + rand(0, 2) * DAY;
    for (let v = 0; v < visits; v++) {
      if (cursor > now - 1 * DAY) break;
      const svc = v === 0 ? primary : followUpService(primary);
      const dayStart = startOfDay(cursor);
      const appt = scheduleOnDay(p, svc, dayStart, v === 0 && lead ? "completed" : pastStatus(cursor));
      if (!appt) { cursor += DAY; continue; }
      cursor += rand(featured ? 12 : 10, featured ? 30 : 70) * DAY;
    }
  }

  // Today's schedule: clinic-wide
  const eligibleForToday = patients.filter((p) => p.leadId === null || leadById.get(p.leadId!)?.stage === "converted");
  const todayTargets = new Date(today0).getDay() === 5 ? 8 : 14; // Friday evening clinic is lighter
  let todayCount = appointments.filter((a) => startOfDay(new Date(a.startAt).getTime()) === today0).length;
  let guard = 0;
  while (todayCount < todayTargets && guard++ < 80) {
    const p = pick(eligibleForToday);
    const svc = pick(services);
    const appt = scheduleOnDay(p, svc, today0, "confirmed");
    if (!appt) continue;
    const start = new Date(appt.startAt).getTime();
    const end = start + appt.durationMin * MIN;
    let status: AppointmentStatus;
    if (end <= now) status = chance(0.86) ? "completed" : "no_show";
    else if (start <= now) status = "in_progress";
    else if (start - now < 40 * MIN) status = "arrived";
    else status = chance(0.75) ? "confirmed" : "pending";
    // Today's visits: feedback hasn't come in yet
    appt.status = status;
    todayCount++;
  }

  // Upcoming two weeks
  for (let i = 0; i < 120; i++) {
    const p = pick(eligibleForToday);
    const svc = serviceById.get(weighted(SERVICE_DEMAND))!;
    const day = today0 + int(1, 14) * DAY;
    scheduleOnDay(p, svc, day, weighted<AppointmentStatus>({ confirmed: 55, pending: 30, requested: 15 }));
  }

  // Background clinic volume: returning patients filling the daily schedule (Friday evenings are quieter)
  // Most repeat volume comes from a loyal core; the rest only return on their own schedule,
  // so some patients lapse and retention is realistic (deterministic — no extra PRNG draws)
  const returning = patients.filter((p, i) => (p.leadId === null || leadById.get(p.leadId!)?.stage === "converted") && i % 5 < 3);
  for (let d = 180; d >= 1; d--) {
    const dayStart = today0 - d * DAY;
    const growth = 1 - d / 180; // volume grows over the window
    const n = new Date(dayStart).getDay() === 5 ? int(1, 2) : int(3, 5) + Math.round(growth * 3);
    for (let i = 0; i < n; i++) {
      const p = pick(returning);
      if (new Date(p.createdAt).getTime() > dayStart) continue;
      const svc = pick(services);
      scheduleOnDay(p, svc, dayStart, pastStatus(dayStart + 12 * HOUR));
    }
  }

  appointments.sort((a, b) => a.startAt.localeCompare(b.startAt));

  /* Patient status from behaviour */
  const apptsByPatient = new Map<string, Appointment[]>();
  for (const a of appointments) {
    const list = apptsByPatient.get(a.patientId) ?? [];
    list.push(a);
    apptsByPatient.set(a.patientId, list);
  }
  for (const p of patients) {
    const list = apptsByPatient.get(p.id) ?? [];
    const lastDone = [...list].reverse().find((a) => a.status === "completed");
    const upcoming = list.some((a) => new Date(a.startAt).getTime() > now);
    // VIP = most loyal patients (many completed visits), not spend
    const completedVisits = list.filter((a) => a.status === "completed").length;
    const createdDays = (now - new Date(p.createdAt).getTime()) / DAY;
    if (completedVisits >= 9 || p.tags.includes("VIP")) p.status = "vip";
    else if (createdDays < 30) p.status = "new";
    else if (!upcoming && (!lastDone || now - new Date(lastDone.startAt).getTime() > 90 * DAY)) p.status = "inactive";
    else p.status = "active";
    if (p.status === "vip" && !p.tags.includes("VIP")) p.tags = ["VIP", ...p.tags];
  }

  /* ================================================================ */
  /* CONVERSATIONS & MESSAGES                                         */
  /* ================================================================ */
  const conversations: Conversation[] = [];
  const messages: Message[] = [];
  const patientById = new Map(patients.map((p) => [p.id, p]));

  const channelFor = (source: LeadSource): Channel =>
    source === "instagram" ? "instagram" : source === "facebook" ? "messenger" : source === "website" || source === "google" ? "website" : "whatsapp";

  const scriptFor = (specialty: string, key?: string): ConversationScript => {
    if (key) return SCRIPTS.find((s) => s.key === key)!;
    const options = SCRIPTS.filter((s) => s.specialty === specialty);
    return options.length ? pick(options) : pick(SCRIPTS.filter((s) => s.specialty !== "any"));
  };

  const fill = (text: string, ctx: { first: LocalizedText; doctor: Staff; branch: LocalizedText }) =>
    text
      .replaceAll("{firstEn}", ctx.first.en)
      .replaceAll("{first}", ctx.first.ar)
      .replaceAll("{doctorEn}", ctx.doctor.name.en)
      .replaceAll("{doctor}", ctx.doctor.name.ar)
      .replaceAll("{branchEn}", ctx.branch.en)
      .replaceAll("{branch}", ctx.branch.ar);

  const makeConversation = (opts: {
    name: LocalizedText;
    source: LeadSource;
    patientId: string | null;
    leadId: string | null;
    specialty: string;
    branchId: string;
    scriptKey?: string;
    state: ConversationState;
    assignedTo: string | null;
    priority: Priority;
    lastAt: number;
  }) => {
    const script = scriptFor(opts.specialty, opts.scriptKey);
    const svcSpecialty = script.specialty === "any" ? opts.specialty : script.specialty;
    const docPool = doctors.filter((d) => d.specialty === svcSpecialty);
    const doctor = docPool.find((d) => d.branchId === opts.branchId) ?? docPool[0] ?? doctors[0];
    const branch = BRANCHES.find((b) => b.id === doctor.branchId)!;
    const firstName: LocalizedText = { en: opts.name.en.split(" ")[0], ar: opts.name.ar.split(" ")[0] };
    const ctx = { first: firstName, doctor, branch: branch.name };

    let lines = script.lines;
    let state = opts.state;
    // If the state expects the patient to reply next, trim to end on an outgoing message
    if (state === "waiting_patient") {
      const lastOut = lines.map((l) => l.dir).lastIndexOf("out");
      if (lastOut >= 0) lines = lines.slice(0, lastOut + 1);
    } else if (state === "waiting_staff" || state === "ai_pending") {
      if (lines[lines.length - 1].dir === "out") state = "waiting_patient";
    }

    const convId = id("cv");
    const staffAuthor = opts.assignedTo ?? receptionistFor(opts.branchId).id;
    let t = opts.lastAt - (lines.length - 1) * int(3, 25) * MIN;
    const convMessages: Message[] = lines.map((line, idx) => {
      const body = fill(script.lang === "ar" ? line.ar : line.en, ctx);
      const translation = fill(script.lang === "ar" ? line.en : line.ar, ctx);
      const msg: Message = {
        id: id("msg"),
        conversationId: convId,
        direction: line.dir,
        kind: "message",
        author: line.dir === "in" ? "contact" : "staff",
        staffId: line.dir === "out" ? staffAuthor : undefined,
        body,
        bodyTranslation: translation,
        sentAt: iso(t),
        status: line.dir === "out" ? (idx === lines.length - 1 && state === "waiting_patient" ? "delivered" : "read") : undefined,
        attachments: line.attachment ? [{ id: id("att"), ...line.attachment }] : undefined,
        // About half of staff replies started from an approved AI draft
        aiAssisted: line.dir === "out" && chance(0.48) ? true : undefined,
      };
      t += int(2, 22) * MIN;
      return msg;
    });
    // Re-anchor so the last message lands exactly at lastAt
    const shift = opts.lastAt - new Date(convMessages[convMessages.length - 1].sentAt).getTime();
    convMessages.forEach((m) => (m.sentAt = iso(new Date(m.sentAt).getTime() + shift)));

    if (chance(0.25) && convMessages.length > 2) {
      const at = new Date(convMessages[1].sentAt).getTime() + 1 * MIN;
      convMessages.splice(2, 0, {
        id: id("msg"),
        conversationId: convId,
        direction: "out",
        kind: "note",
        author: "staff",
        staffId: staffAuthor,
        body: pick([
          "Patient asked for the treatment plan in writing — check with the doctor first.",
          "Returning patient, last visit was with the same doctor.",
          "Prefers afternoon slots. Offer the 5 PM slot first.",
          "Flag: anxious about the procedure, offer a short call with the doctor.",
        ]),
        sentAt: iso(at),
      });
    }

    let trailingIn = 0;
    for (let i = convMessages.length - 1; i >= 0; i--) {
      if (convMessages[i].kind === "note") continue;
      if (convMessages[i].direction === "in") trailingIn++;
      else break;
    }

    conversations.push({
      id: convId,
      channel: channelFor(opts.source),
      patientId: opts.patientId,
      leadId: opts.leadId,
      assignedTo: state === "ai_pending" ? null : opts.assignedTo,
      state,
      priority: opts.priority,
      unread: state === "resolved" ? 0 : trailingIn,
      lastMessageAt: iso(opts.lastAt),
      subject: script.subject,
      language: script.lang,
      aiDraft: state === "ai_pending" || (state === "waiting_staff" && chance(0.5)) ? { ar: fill(script.aiDraft.ar, ctx), en: fill(script.aiDraft.en, ctx) } : null,
      aiDismissed: chance(0.22) ? 1 : 0,
    });
    messages.push(...convMessages);
  };

  // 1) Active leads
  const activeLeads = leads
    .filter((l) => l.status === "open" && ["new", "contacted", "qualified", "booking_requested"].includes(l.stage) && now - new Date(l.createdAt).getTime() < 16 * DAY)
    .slice(-22);
  activeLeads.forEach((lead, i) => {
    const svc = serviceById.get(lead.serviceId)!;
    const state: ConversationState =
      lead.stage === "new" ? (chance(0.6) ? "ai_pending" : "waiting_staff") : weighted<ConversationState>({ waiting_patient: 40, waiting_staff: 40, resolved: 10, ai_pending: 10 });
    const lastAt =
      lead.stage === "new" ? Math.max(new Date(lead.createdAt).getTime() + 2 * MIN, now - rand(0.1, 6) * HOUR) : now - rand(0.2, 40) * HOUR;
    makeConversation({
      name: lead.name,
      source: lead.source,
      patientId: lead.patientId,
      leadId: lead.id,
      specialty: svc.specialty,
      branchId: lead.branchId,
      state,
      assignedTo: i % 6 === 0 ? CURRENT_USER_ID : lead.assignedTo,
      priority: lead.priority,
      lastAt: Math.min(lastAt, now - 2 * MIN),
    });
  });

  // 2) Featured patients — each has a thread
  patients
    .filter((p) => p.leadId && featuredLeadIds.includes(p.leadId))
    .forEach((p, i) => {
      const lead = leadById.get(p.leadId!)!;
      const svc = serviceById.get(lead.serviceId)!;
      makeConversation({
        name: p.name,
        source: lead.source,
        patientId: p.id,
        leadId: lead.id,
        specialty: svc.specialty,
        branchId: p.branchId,
        scriptKey: ["implant", "botox", "physio", "laser", "whitening"][i],
        state: (["waiting_staff", "waiting_patient", "resolved", "ai_pending", "waiting_staff"] as ConversationState[])[i],
        assignedTo: i === 0 || i === 4 ? CURRENT_USER_ID : p.assignedTo,
        priority: i === 0 ? "high" : "medium",
        lastAt: now - (i * 3 + 1) * HOUR - int(1, 40) * MIN,
      });
    });

  // 3) Appointment confirmations for tomorrow, post-visit & reschedules
  const tomorrowAppts = appointments.filter((a) => startOfDay(new Date(a.startAt).getTime()) === today0 + DAY).slice(0, 4);
  tomorrowAppts.forEach((a, i) => {
    const p = patientById.get(a.patientId)!;
    makeConversation({
      name: p.name,
      source: p.source,
      patientId: p.id,
      leadId: p.leadId,
      specialty: serviceById.get(a.serviceId)!.specialty,
      branchId: a.branchId,
      scriptKey: i === 3 ? "reschedule" : "confirm",
      state: i % 2 === 0 ? "resolved" : "waiting_staff",
      assignedTo: receptionistFor(a.branchId).id,
      priority: "medium",
      lastAt: now - rand(1, 8) * HOUR,
    });
  });
  const recentDone = appointments.filter((a) => a.status === "completed" && now - new Date(a.startAt).getTime() < 5 * DAY && now - new Date(a.startAt).getTime() > 12 * HOUR).slice(0, 5);
  recentDone.forEach((a, i) => {
    const p = patientById.get(a.patientId)!;
    makeConversation({
      name: p.name,
      source: p.source,
      patientId: p.id,
      leadId: p.leadId,
      specialty: serviceById.get(a.serviceId)!.specialty,
      branchId: a.branchId,
      scriptKey: "post_visit",
      state: i < 3 ? "resolved" : "waiting_staff",
      assignedTo: receptionistFor(a.branchId).id,
      priority: "low",
      lastAt: now - rand(10, 70) * HOUR,
    });
  });

  conversations.sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));

  /* ================================================================ */
  /* TASKS                                                            */
  /* ================================================================ */
  const tasks: Task[] = [];
  const addTask = (t: Omit<Task, "id" | "status" | "completedAt"> & { done?: boolean }) => {
    const { done, ...rest } = t;
    const created = new Date(rest.createdAt).getTime();
    tasks.push({
      id: id("tk"),
      ...rest,
      status: done ? "done" : "open",
      completedAt: done ? iso(((x) => (x > now - 30 * MIN ? Math.max(created + 10 * MIN, now - rand(1, 20) * HOUR) : x))(Math.max(created + 2 * HOUR, new Date(rest.dueAt).getTime() - rand(0, 6) * HOUR))) : null,
    });
  };
  const svcName = (sid: string) => serviceById.get(sid)!.name;

  leads
    .filter((l) => l.followUpAt && l.status === "open")
    .slice(-16)
    .forEach((l) => {
      const isNew = l.stage === "new";
      const cat: TaskCategory = isNew ? "reply_lead" : "follow_up";
      addTask({
        title: isNew ? `Reply to new lead — ${l.name.en}` : `Follow up with ${l.name.en} about ${svcName(l.serviceId).en}`,
        titleAr: isNew ? `الرد على عميل جديد — ${l.name.ar}` : `متابعة ${l.name.ar} بخصوص ${svcName(l.serviceId).ar}`,
        category: cat,
        patientId: l.patientId,
        leadId: l.id,
        assignedTo: l.assignedTo ?? receptionistFor(l.branchId).id,
        dueAt: l.followUpAt!,
        priority: l.priority,
        createdAt: l.lastContactAt ?? l.createdAt,
      });
    });

  appointments
    .filter((a) => startOfDay(new Date(a.startAt).getTime()) === today0 + DAY && a.status !== "cancelled")
    .slice(0, 6)
    .forEach((a, i) => {
      const p = patientById.get(a.patientId)!;
      addTask({
        title: `Confirm tomorrow's appointment — ${p.name.en}`,
        titleAr: `تأكيد ميعاد بكرة — ${p.name.ar}`,
        category: "confirm_appointment",
        patientId: p.id,
        leadId: p.leadId,
        assignedTo: receptionistFor(a.branchId).id,
        dueAt: iso(dayAt(today0, 13 + i)),
        priority: "medium",
        createdAt: iso(today0 - DAY + 9 * HOUR),
        done: i < 2,
      });
    });

  appointments
    .filter((a) => a.status === "completed" && now - new Date(a.startAt).getTime() < 6 * DAY)
    .slice(-7)
    .forEach((a, i) => {
      const p = patientById.get(a.patientId)!;
      const start = new Date(a.startAt).getTime();
      addTask({
        title: `Post-visit check-in — ${p.name.en}`,
        titleAr: `متابعة بعد الزيارة — ${p.name.ar}`,
        category: "post_visit",
        patientId: p.id,
        leadId: p.leadId,
        assignedTo: receptionistFor(a.branchId).id,
        dueAt: iso(startOfDay(start + 2 * DAY) + 12 * HOUR),
        priority: "low",
        createdAt: iso(start + a.durationMin * MIN),
        done: i % 3 === 0,
      });
    });

  patients
    .filter((p) => p.status === "vip" || p.tags.includes("Needs reminders"))
    .slice(0, 4)
    .forEach((p, i) => {
      addTask({
        title: `Book treatment session #${i + 2} — ${p.name.en}`,
        titleAr: `حجز جلسة العلاج رقم ${i + 2} — ${p.name.ar}`,
        category: "follow_up",
        patientId: p.id,
        leadId: p.leadId,
        assignedTo: "st_rana",
        dueAt: iso(dayAt(today0 + (i - 2) * DAY, 15)),
        priority: "high",
        createdAt: iso(today0 - 8 * DAY),
      });
    });

  patients
    .filter((p) => p.status === "inactive")
    .slice(0, 5)
    .forEach((p, i) => {
      addTask({
        title: `Reactivation call — ${p.name.en}`,
        titleAr: `مكالمة إعادة تنشيط — ${p.name.ar}`,
        category: "call",
        patientId: p.id,
        leadId: p.leadId,
        assignedTo: i % 2 ? "st_mostafa" : "st_rana",
        dueAt: iso(dayAt(today0 + (i - 1) * DAY, 12)),
        priority: "medium",
        createdAt: iso(today0 - 5 * DAY),
        done: i === 0,
      });
    });

  // The signed-in manager's own queue (so "My tasks" isn't empty)
  patients
    .filter((p) => p.status === "vip")
    .slice(0, 2)
    .forEach((p, i) => {
      addTask({
        title: `Review care plan with the doctor — ${p.name.en}`,
        titleAr: `مراجعة خطة الرعاية مع الدكتور — ${p.name.ar}`,
        category: "follow_up",
        patientId: p.id,
        leadId: p.leadId,
        assignedTo: CURRENT_USER_ID,
        dueAt: iso(dayAt(today0 + i * DAY, 16)),
        priority: "high",
        createdAt: iso(today0 - 2 * DAY + 11 * HOUR),
      });
    });
  leads
    .filter((l) => l.status === "lost" && l.lostReason === "availability")
    .slice(-3)
    .forEach((l, i) => {
      addTask({
        title: `Win-back call: offer new slots — ${l.name.en}`,
        titleAr: `مكالمة استرجاع: اعرض مواعيد جديدة — ${l.name.ar}`,
        category: "call",
        patientId: l.patientId,
        leadId: l.id,
        assignedTo: CURRENT_USER_ID,
        dueAt: iso(dayAt(today0 + (i - 1) * DAY, 13)),
        priority: i === 0 ? "high" : "medium",
        createdAt: iso(today0 - 4 * DAY + 10 * HOUR),
      });
    });

  // Completed history
  leads
    .filter((l) => l.stage === "converted")
    .slice(-12)
    .forEach((l) => {
      const due = new Date(l.createdAt).getTime() + DAY;
      addTask({
        title: `Call ${l.name.en} to qualify`,
        titleAr: `الاتصال بـ ${l.name.ar} للتأهيل`,
        category: "call",
        patientId: l.patientId,
        leadId: l.id,
        assignedTo: l.assignedTo ?? "st_mona",
        dueAt: iso(due),
        priority: "medium",
        createdAt: l.createdAt,
        done: true,
      });
    });

  /* ================================================================ */
  /* NOTES, DOCUMENTS                                                 */
  /* ================================================================ */
  const notes: Note[] = [];
  for (const p of patients) {
    if (!chance(0.42)) continue;
    const n = int(1, 2);
    for (let i = 0; i < n; i++) {
      const created = new Date(p.createdAt).getTime() + rand(0, Math.max(1, (now - new Date(p.createdAt).getTime()) / DAY)) * DAY;
      notes.push({ id: id("nt"), patientId: p.id, leadId: p.leadId, authorId: p.assignedTo ?? "st_mona", body: pick(NOTE_POOL), createdAt: iso(Math.min(created, now - HOUR)) });
    }
  }
  for (const l of leads) {
    if (l.patientId || l.status !== "open" || !chance(0.3)) continue;
    notes.push({ id: id("nt"), patientId: null, leadId: l.id, authorId: l.assignedTo ?? "st_mona", body: pick(NOTE_POOL), createdAt: l.lastContactAt ?? l.createdAt });
  }

  const documents: PatientDocument[] = [];
  for (const p of patients) {
    const done = (apptsByPatient.get(p.id) ?? []).filter((a) => a.status === "completed");
    if (!done.length) continue;
    const specialty = serviceById.get(done[0].serviceId)!.specialty;
    const pool = DOC_POOL[specialty];
    const n = Math.min(pool.length, int(0, 3));
    for (let i = 0; i < n; i++) {
      const a = done[Math.min(i, done.length - 1)];
      documents.push({ id: id("doc"), patientId: p.id, name: pool[i].name, kind: pool[i].kind, sizeKb: int(180, 4200), uploadedAt: a.startAt, uploadedBy: a.doctorId });
    }
  }

  /* ================================================================ */
  /* ACTIVITY TIMELINE                                                */
  /* ================================================================ */
  const activities: Activity[] = [];
  const act = (type: Activity["type"], at: string, ref: { patientId?: string | null; leadId?: string | null; actorId?: string | null }, meta: Activity["meta"] = {}) =>
    activities.push({ id: id("ac"), type, at, patientId: ref.patientId ?? null, leadId: ref.leadId ?? null, actorId: ref.actorId ?? null, meta });

  for (const l of leads) {
    act("lead_created", l.createdAt, { leadId: l.id, patientId: l.patientId }, { source: l.source, serviceId: l.serviceId });
    if (l.assignedTo) act("assigned", iso(new Date(l.createdAt).getTime() + 4 * MIN), { leadId: l.id, patientId: l.patientId, actorId: "st_omar" }, { staffId: l.assignedTo });
    if (l.stage !== "new" || l.status === "lost") {
      act("stage_changed", l.stageChangedAt, { leadId: l.id, patientId: l.patientId, actorId: l.assignedTo }, { stage: l.status === "lost" ? "lost" : l.stage });
    }
  }
  for (const p of patients) act("patient_created", p.createdAt, { patientId: p.id, leadId: p.leadId, actorId: p.assignedTo }, {});
  for (const a of appointments) {
    const p = patientById.get(a.patientId)!;
    const start = new Date(a.startAt).getTime();
    const bookedAt = Math.max(new Date(p.createdAt).getTime(), start - rand(1, 6) * DAY);
    // Keep storage lean: booking events only for the recent window and the future
    if (now - start < 45 * DAY) act("appointment_booked", iso(bookedAt > now - 10 * MIN ? Math.max(new Date(p.createdAt).getTime(), now - rand(0.5, 36) * HOUR) : bookedAt), { patientId: p.id, leadId: p.leadId, actorId: receptionistFor(a.branchId).id }, { appointmentId: a.id, serviceId: a.serviceId, doctorId: a.doctorId, startAt: a.startAt });
    if (start < now) {
      if (a.status === "completed") act("appointment_completed", iso(start + a.durationMin * MIN), { patientId: p.id, leadId: p.leadId, actorId: a.doctorId }, { appointmentId: a.id, serviceId: a.serviceId, doctorId: a.doctorId });
      if (a.status === "cancelled") act("appointment_cancelled", iso(start - rand(2, 20) * HOUR), { patientId: p.id, leadId: p.leadId }, { appointmentId: a.id, serviceId: a.serviceId });
    }
  }
  // Feedback usually arrives the evening after the visit (recent window only, to keep storage lean)
  for (const a of appointments) {
    if (a.rating == null) continue;
    const at = new Date(a.startAt).getTime() + a.durationMin * MIN + 6 * HOUR;
    if (at > now || now - at > 60 * DAY) continue;
    const p = patientById.get(a.patientId)!;
    act("feedback_received", iso(at), { patientId: p.id, leadId: p.leadId }, { appointmentId: a.id, rating: a.rating, doctorId: a.doctorId, serviceId: a.serviceId });
  }
  for (const c of conversations) {
    const msgs = messages.filter((m) => m.conversationId === c.id && m.kind === "message");
    act("conversation_started", msgs[0].sentAt, { patientId: c.patientId, leadId: c.leadId }, { conversationId: c.id, channel: c.channel });
    const lastIn = [...msgs].reverse().find((m) => m.direction === "in");
    if (lastIn) act("message_received", lastIn.sentAt, { patientId: c.patientId, leadId: c.leadId }, { conversationId: c.id, channel: c.channel, preview: lastIn.body.slice(0, 80) });
  }
  for (const t of tasks) {
    act("task_created", t.createdAt, { patientId: t.patientId, leadId: t.leadId, actorId: "st_omar" }, { taskId: t.id, title: t.title });
    if (t.completedAt) act("task_completed", t.completedAt, { patientId: t.patientId, leadId: t.leadId, actorId: t.assignedTo }, { taskId: t.id, title: t.title });
  }
  for (const n of notes) act("note_added", n.createdAt, { patientId: n.patientId, leadId: n.leadId, actorId: n.authorId }, { noteId: n.id });

  activities.sort((a, b) => b.at.localeCompare(a.at));

  const { automations, automationRuns } = seedAutomations({ now, leads, patients, appointments, tasks, staff: STAFF, ownerId: "st_owner" });

  const db: Database = {
    version: DB_VERSION,
    generatedAt: iso(now),
    branches: BRANCHES,
    staff: STAFF,
    services: SERVICES,
    leads,
    patients,
    appointments,
    conversations,
    messages,
    tasks,
    notes,
    activities,
    documents,
    automations,
    automationRuns,
    campaigns: [],
    settings: {},
  };
  db.campaigns = seedCampaigns(db, now, "st_owner");
  return db;
}
