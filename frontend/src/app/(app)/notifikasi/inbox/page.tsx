import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { WaInboxPage } from "@/features/notifikasi/wa-inbox-page";

export const metadata: Metadata = { title: "Kotak Masuk WhatsApp" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <WaInboxPage />
    </Suspense>
  );
}
