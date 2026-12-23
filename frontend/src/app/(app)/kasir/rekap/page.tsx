import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { RekapKasirPage } from "@/features/billing/rekap-kasir-page";

export const metadata: Metadata = { title: "Rekap Kasir" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <RekapKasirPage />
    </Suspense>
  );
}
