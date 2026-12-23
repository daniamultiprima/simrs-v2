/**
 * /master/icd — master ICD-10 & ICD-9-CM (impor berkas resmi, sinkron BPJS, flag koding).
 * Segmen statis ini didahulukan Next.js di atas /master/[resource].
 */
import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { IcdPage } from "@/features/master/icd/icd-page";

export const metadata: Metadata = { title: "ICD-10 & ICD-9-CM" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <IcdPage />
    </Suspense>
  );
}
