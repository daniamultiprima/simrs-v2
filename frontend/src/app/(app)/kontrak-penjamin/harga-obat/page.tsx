import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { HargaObatPage } from "@/features/kontrak/harga-obat-page";

export const metadata: Metadata = { title: "Harga Obat per Penjamin" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <HargaObatPage />
    </Suspense>
  );
}
