/** Emulates /api/staff/, /api/branches/, /api/services/ (owners & managers change, nothing is hard-deleted) */
import type { Branch, ID, Service, Staff } from "@/types";
import type { BranchInput, ServiceInput, StaffInput } from "@/types/api";
import { delay, mutate, newId } from "../db";
import { CURRENT_USER_ID } from "@/mock-data/seeds";

const fail = (code: string) => {
  throw new Error(code);
};

export function createStaff(input: StaffInput): Promise<Staff> {
  try {
    const s = mutate((db) => {
      const email = (input.email ?? "").trim().toLowerCase();
      if (email && db.staff.some((x) => x.email.toLowerCase() === email)) fail("duplicate_email");
      const staff: Staff = {
        id: newId("st"),
        name: { en: input.name.en || input.name.ar, ar: input.name.ar || input.name.en },
        role: input.role,
        email,
        phone: input.phone ?? "",
        branchId: input.branchId,
        avatarHue: Math.floor(Math.random() * 360),
        ...(input.role === "doctor" && input.specialty ? { specialty: input.specialty } : {}),
        active: true,
      };
      db.staff.push(staff);
      return staff;
    });
    return delay(s, 250);
  } catch (e) {
    return Promise.reject(e);
  }
}

export function updateStaff(id: ID, patch: Partial<StaffInput> & { active?: boolean }): Promise<Staff> {
  try {
    const s = mutate((db) => {
      const staff = db.staff.find((x) => x.id === id);
      if (!staff) fail("not_found");
      if (patch.active === false && (id === CURRENT_USER_ID || staff!.role === "owner")) fail("forbidden");
      const email = patch.email?.trim().toLowerCase();
      if (email && db.staff.some((x) => x.id !== id && x.email.toLowerCase() === email)) fail("duplicate_email");
      Object.assign(staff!, {
        ...patch,
        ...(patch.name ? { name: { en: patch.name.en || patch.name.ar, ar: patch.name.ar || patch.name.en } } : {}),
        ...(email !== undefined ? { email } : {}),
      });
      if (staff!.role !== "doctor") delete staff!.specialty;
      return { ...staff! };
    });
    return delay(s, 250);
  } catch (e) {
    return Promise.reject(e);
  }
}

export function createBranch(input: BranchInput): Promise<Branch> {
  const b = mutate((db) => {
    const branch: Branch = { id: newId("br"), name: { en: input.name.en || input.name.ar, ar: input.name.ar || input.name.en }, address: input.address ?? { en: "", ar: "" }, phone: input.phone ?? "" };
    db.branches.push(branch);
    return branch;
  });
  return delay(b, 250);
}

export function updateBranch(id: ID, patch: Partial<BranchInput>): Promise<Branch> {
  try {
    const b = mutate((db) => {
      const branch = db.branches.find((x) => x.id === id);
      if (!branch) fail("not_found");
      Object.assign(branch!, patch);
      return { ...branch! };
    });
    return delay(b, 250);
  } catch (e) {
    return Promise.reject(e);
  }
}

export function createService(input: ServiceInput): Promise<Service> {
  const s = mutate((db) => {
    const service: Service = { id: newId("sv"), ...input, name: { en: input.name.en || input.name.ar, ar: input.name.ar || input.name.en } };
    db.services.push(service);
    return service;
  });
  return delay(s, 250);
}

export function updateService(id: ID, patch: Partial<ServiceInput>): Promise<Service> {
  try {
    const s = mutate((db) => {
      const service = db.services.find((x) => x.id === id);
      if (!service) fail("not_found");
      Object.assign(service!, patch);
      return { ...service! };
    });
    return delay(s, 250);
  } catch (e) {
    return Promise.reject(e);
  }
}
