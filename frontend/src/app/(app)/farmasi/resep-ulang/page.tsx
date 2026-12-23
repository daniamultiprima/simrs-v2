import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { ResepUlangPage } from "@/features/farmasi/resep-ulang-page";

export const metadata: Metadata = { title: "Resep Ulang Portal" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <ResepUlangPage />
    </Suspense>
  );
}
