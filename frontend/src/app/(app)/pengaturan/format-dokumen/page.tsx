import type { Metadata } from "next";
import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";
import { FormatDokumenPage } from "@/features/format-dokumen/format-dokumen-page";

export const metadata: Metadata = { title: "Format Dokumen & Ekspor" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <FormatDokumenPage />
    </Suspense>
  );
}
