import { CetakLaporan } from "@/features/akuntansi/cetak-laporan";

/** Cetak laporan keuangan: /cetak/akuntansi/posisi-keuangan?per=… dst. */
export default async function Page({ params }: PageProps<"/cetak/akuntansi/[laporan]">) {
  const { laporan } = await params;
  return <CetakLaporan jenis={laporan} />;
}
