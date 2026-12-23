import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { SuratPage } from "@/features/surat/surat-page";

export const metadata: Metadata = { title: "Surat Keterangan" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <SuratPage />
    </Suspense>
  );
}
