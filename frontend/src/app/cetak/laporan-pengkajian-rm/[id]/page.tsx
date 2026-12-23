import { CetakLaporanPengkajian } from "@/features/pengkajian-rm/cetak-laporan";

/** /cetak/laporan-pengkajian-rm/<pengkajian_id> */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakLaporanPengkajian id={Number(id)} />;
}
