import { CetakLaporanOperasi } from "@/features/kamar-operasi/cetak-laporan-operasi";

export default async function Page({ params }: PageProps<"/cetak/laporan-operasi/[id]">) {
  const { id } = await params;
  return <CetakLaporanOperasi id={Number(id)} />;
}
