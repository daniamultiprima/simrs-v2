import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { AlatBantuPage } from "@/features/kontrak/alat-bantu-page";

export const metadata: Metadata = { title: "Klaim Alat Bantu JKN" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <AlatBantuPage />
    </Suspense>
  );
}
