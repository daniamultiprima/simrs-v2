import type { Metadata } from "next";
import { Suspense } from "react";
import { CetakTabel } from "@/components/print/cetak-tabel";

export const metadata: Metadata = { title: "Cetak Tabel" };

/** /cetak/tabel?k=<kunci> — cetak/PDF tabel dari menu Ekspor (data dititipkan di localStorage). */
export default function Page() {
  return (
    <Suspense>
      <CetakTabel />
    </Suspense>
  );
}
