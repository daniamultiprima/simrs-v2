import type { Metadata } from "next";
import { FhirApiPage } from "@/features/fhir-api/fhir-api-page";

export const metadata: Metadata = { title: "Klien API FHIR" };

export default function Page() {
  return <FhirApiPage />;
}
