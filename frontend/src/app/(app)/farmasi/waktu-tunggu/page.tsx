import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { WaktuTungguObatPage } from "@/features/farmasi/waktu-tunggu-page";

export const metadata: Metadata = { title: "Waktu Tunggu Obat" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <WaktuTungguObatPage />
    </Suspense>
  );
}
