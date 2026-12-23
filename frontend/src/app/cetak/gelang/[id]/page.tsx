import { GelangPrint } from "@/features/pendaftaran/print-pages";

/** /cetak/gelang/<kunjunganId> — gelang identitas pasien. */
export default async function Page({ params }: PageProps<"/cetak/gelang/[id]">) {
  const { id } = await params;
  return <GelangPrint id={Number(id)} />;
}
