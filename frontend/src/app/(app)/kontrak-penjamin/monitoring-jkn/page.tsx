import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { MonitoringJknPage } from "@/features/kontrak/monitoring-page";

export const metadata: Metadata = { title: "Monitoring Biaya JKN" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <MonitoringJknPage />
    </Suspense>
  );
}
