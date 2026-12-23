import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { UtilisasiOkPage } from "@/features/kamar-operasi/utilisasi-page";

export const metadata: Metadata = { title: "Utilisasi Kamar Operasi" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <UtilisasiOkPage />
    </Suspense>
  );
}
