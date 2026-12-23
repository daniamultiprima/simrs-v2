import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { IcuDetailPage } from "@/features/icu/icu-detail-page";

export const metadata: Metadata = { title: "Flowsheet ICU / HCU" };

/** /icu/<kunjunganId> — flowsheet intensif satu kunjungan (?tab=&tanggal=&jam_mulai=&iwl=). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<Spinner />}>
      <IcuDetailPage kunjunganId={Number(id)} />
    </Suspense>
  );
}
