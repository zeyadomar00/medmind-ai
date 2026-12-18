"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { useDemoMode } from "@/hooks/queries";
import { getBookingSettings, getHours, resolveSettings, setClinicSchedule, subscribeSchedule } from "@/lib/clinic-settings";
import { CLINIC } from "@/mock-data/seeds";
import type { LocalizedText } from "@/types";

export const SETTINGS_KEY = ["clinic-settings"] as const;

/** Clinic settings with defaults filled in. Readable by every signed-in staff member. */
export function useClinicSettings() {
  const q = useQuery({ queryKey: SETTINGS_KEY, queryFn: api.getClinicSettings, staleTime: 60_000 });
  const resolved = React.useMemo(() => resolveSettings(q.data), [q.data]);
  return { ...q, resolved };
}

/** Mounted once in the app shell: keeps the working-hours store in step with the saved settings */
export function ClinicSettingsSync() {
  const { data } = useClinicSettings();
  React.useEffect(() => {
    if (data) setClinicSchedule(data.hours, data.booking);
  }, [data]);
  return null;
}

/** Re-renders when working hours / booking rules change */
export function useClinicSchedule() {
  const hours = React.useSyncExternalStore(subscribeSchedule, getHours, getHours);
  const booking = React.useSyncExternalStore(subscribeSchedule, getBookingSettings, getBookingSettings);
  return { hours, booking };
}

/** Generic wording until the owner fills Settings → Clinic profile (bootstrap_clinic sets it on install) */
const UNNAMED: LocalizedText = { en: "our clinic", ar: "العيادة" };

/** This deployment's clinic name. The demo clinic's name is used only by the in-browser demo (mock mode). */
export function useClinicName(): LocalizedText {
  const { resolved } = useClinicSettings();
  const demo = useDemoMode();
  const n = resolved.profile?.name;
  if (n && (n.en || n.ar)) return { en: n.en || n.ar, ar: n.ar || n.en };
  // The demo clinic's name only where the deployment is a demo (never in a customer deployment)
  return api.API_MODE === "mock" || demo ? CLINIC.name : UNNAMED;
}
