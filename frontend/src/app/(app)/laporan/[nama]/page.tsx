import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";
import { LaporanPage } from "@/features/laporan/laporan-page";

/** /laporan/kunjungan, /laporan/morbiditas, ... (lihat features/laporan/catalog.ts) */
export default async function Page({ params }: PageProps<"/laporan/[nama]">) {
  const { nama } = await params;
  return (
    <Suspense fallback={<Spinner />}>
      <LaporanPage nama={nama} />
    </Suspense>
  );
}
