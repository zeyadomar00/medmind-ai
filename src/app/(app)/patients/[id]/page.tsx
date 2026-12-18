"use client";

import { Suspense, use } from "react";
import { PatientProfile } from "@/features/patients/patient-profile";

export default function PatientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <PatientProfile id={id} />
    </Suspense>
  );
}
