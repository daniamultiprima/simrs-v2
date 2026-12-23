import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { KinerjaIgdPage } from "@/features/igd/kinerja-page";

export const metadata: Metadata = { title: "Kinerja IGD" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <KinerjaIgdPage />
    </Suspense>
  );
}
