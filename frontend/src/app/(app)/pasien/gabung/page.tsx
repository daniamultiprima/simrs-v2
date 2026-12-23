import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { GabungPasienPage } from "@/features/pasien-gabung/gabung-page";

export const metadata: Metadata = { title: "Gabung Pasien Ganda" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <GabungPasienPage />
    </Suspense>
  );
}
