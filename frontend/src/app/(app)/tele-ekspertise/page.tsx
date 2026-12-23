import type { Metadata } from "next";
import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";
import { EkspertisePage } from "@/features/telekonsultasi/ekspertise-page";

export const metadata: Metadata = { title: "Tele-ekspertise Antar-RS" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <EkspertisePage />
    </Suspense>
  );
}
