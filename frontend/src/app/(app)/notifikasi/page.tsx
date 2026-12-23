import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { NotifikasiPage } from "@/features/notifikasi/notifikasi-page";

export const metadata: Metadata = { title: "Notifikasi" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <NotifikasiPage />
    </Suspense>
  );
}
