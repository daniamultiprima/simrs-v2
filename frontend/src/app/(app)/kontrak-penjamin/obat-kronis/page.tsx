import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { ObatKronisPage } from "@/features/kontrak/obat-kronis-page";

export const metadata: Metadata = { title: "Obat Kronis JKN" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <ObatKronisPage />
    </Suspense>
  );
}
