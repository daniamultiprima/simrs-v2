import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { MonitorIntegrasiPage } from "@/features/monitor-integrasi/monitor-page";

export const metadata: Metadata = { title: "Monitor Integrasi" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <MonitorIntegrasiPage />
    </Suspense>
  );
}
