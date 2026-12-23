import { Suspense } from "react";
import { CetakEtiketGizi } from "@/features/gizi/cetak-etiket-gizi";

/**
 * /cetak/etiket-gizi/batch?tanggal=&waktu_makan=&unit_id=
 * Segmen [id] dipakai sebagai nama batch ("batch"); isi etiket mengikuti query filter.
 */
export default async function Page({ params }: PageProps<"/cetak/etiket-gizi/[id]">) {
  await params;
  return (
    <Suspense>
      <CetakEtiketGizi />
    </Suspense>
  );
}
