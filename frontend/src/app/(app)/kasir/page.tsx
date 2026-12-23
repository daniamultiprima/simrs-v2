import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { KasirPage } from "@/features/billing/kasir-page";

export const metadata: Metadata = { title: "Kasir" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <KasirPage />
    </Suspense>
  );
}
