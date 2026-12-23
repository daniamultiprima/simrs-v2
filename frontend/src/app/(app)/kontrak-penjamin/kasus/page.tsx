import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { KasusPage } from "@/features/kontrak/kasus-page";

export const metadata: Metadata = { title: "Kasus KLL & Kecelakaan Kerja" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <KasusPage />
    </Suspense>
  );
}
