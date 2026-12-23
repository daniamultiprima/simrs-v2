import type { Metadata } from "next";
import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";
import { PengaturanPage } from "@/features/pengaturan/pengaturan-page";

export const metadata: Metadata = { title: "Identitas & Tampilan" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <PengaturanPage />
    </Suspense>
  );
}
