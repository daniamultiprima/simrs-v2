import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { KekosonganObatPage } from "@/features/farmasi/kekosongan-page";

export const metadata: Metadata = { title: "Kekosongan Obat" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <KekosonganObatPage />
    </Suspense>
  );
}
