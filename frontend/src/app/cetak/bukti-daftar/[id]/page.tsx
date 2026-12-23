import { BuktiDaftarPrint } from "@/features/pendaftaran/print-pages";

/** /cetak/bukti-daftar/<kunjunganId> — bukti pendaftaran (struk 80 mm). */
export default async function Page({ params }: PageProps<"/cetak/bukti-daftar/[id]">) {
  const { id } = await params;
  return <BuktiDaftarPrint id={Number(id)} />;
}
