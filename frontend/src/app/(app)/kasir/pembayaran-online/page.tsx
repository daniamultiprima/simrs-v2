import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { MonitorPembayaranOnlinePage } from "@/features/pembayaran-online/monitor-page";

export const metadata: Metadata = { title: "Pembayaran Online" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <MonitorPembayaranOnlinePage />
    </Suspense>
  );
}
