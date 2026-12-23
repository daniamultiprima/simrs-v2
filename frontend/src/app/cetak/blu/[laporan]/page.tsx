import { CetakLaporanSap } from "@/features/blu/cetak-sap";

/** Cetak laporan basis SAP: /cetak/blu/lra?dari=…&sampai=… · /cetak/blu/calk?tahun=… */
export default async function Page({ params }: { params: Promise<{ laporan: string }> }) {
  const { laporan } = await params;
  return <CetakLaporanSap jenis={laporan} />;
}
