import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { PemusnahanPage } from "@/features/logistik/pemusnahan-page";

export const metadata: Metadata = { title: "Pemusnahan Persediaan" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <PemusnahanPage />
    </Suspense>
  );
}
