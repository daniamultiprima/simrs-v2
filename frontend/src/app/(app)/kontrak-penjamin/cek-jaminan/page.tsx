import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { CekJaminanPage } from "@/features/kontrak/cek-jaminan-page";

export const metadata: Metadata = { title: "Cek Jaminan" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <CekJaminanPage />
    </Suspense>
  );
}
