import type { Metadata } from "next";
import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";
import { PenggunaPage } from "@/features/pengguna/pengguna-page";

export const metadata: Metadata = { title: "Pengguna & Akses" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <PenggunaPage />
    </Suspense>
  );
}
