import { CetakMeso } from "@/features/farmasi-klinis/cetak-meso";

/** /cetak/meso/[id] — formulir kuning BPOM (laporan efek samping obat) untuk disalin ke e-MESO. */
export default async function Page({ params }: PageProps<"/cetak/meso/[id]">) {
  const { id } = await params;
  return <CetakMeso id={Number(id)} />;
}
