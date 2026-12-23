import type { Metadata } from "next";
import { Suspense } from "react";
import { SmpkForm } from "@/features/smpk/smpk-form";

export const metadata: Metadata = { title: "SMPK" };

/** /smpk/baru?kunjungan=&surat= (terbitkan) · /smpk/:id (detail & koreksi). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const n = Number(id);
  return (
    <Suspense>
      <SmpkForm id={id === "baru" || !Number.isSafeInteger(n) || n <= 0 ? null : n} />
    </Suspense>
  );
}
