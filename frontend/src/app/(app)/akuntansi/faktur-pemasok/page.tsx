import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { FakturPemasokPage } from "@/features/akuntansi/faktur-pemasok-page";

export const metadata: Metadata = { title: "Verifikasi Faktur Pemasok" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <FakturPemasokPage />
    </Suspense>
  );
}
