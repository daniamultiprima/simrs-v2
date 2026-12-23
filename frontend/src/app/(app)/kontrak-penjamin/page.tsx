import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { KontrakPage } from "@/features/kontrak/kontrak-page";

export const metadata: Metadata = { title: "Kontrak Penjamin" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <KontrakPage />
    </Suspense>
  );
}
