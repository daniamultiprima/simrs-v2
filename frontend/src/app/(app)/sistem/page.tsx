import type { Metadata } from "next";
import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";
import { SistemPage } from "@/features/sistem/sistem-page";

export const metadata: Metadata = { title: "Konsol Super Admin" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <SistemPage />
    </Suspense>
  );
}
