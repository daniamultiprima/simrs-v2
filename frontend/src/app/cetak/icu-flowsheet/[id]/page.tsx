import type { Metadata } from "next";
import { CetakFlowsheet } from "@/features/icu/cetak-flowsheet";

export const metadata: Metadata = { title: "Cetak Flowsheet ICU" };

/** /cetak/icu-flowsheet/<kunjunganId>?tanggal=YYYY-MM-DD&jam_mulai=7 */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakFlowsheet id={Number(id)} />;
}
