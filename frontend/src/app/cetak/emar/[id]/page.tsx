import { CetakEmar } from "@/features/emar/cetak-emar";

/** /cetak/emar/<kunjungan_id>?tanggal=YYYY-MM-DD */
export default async function Page({ params }: PageProps<"/cetak/emar/[id]">) {
  const { id } = await params;
  return <CetakEmar kunjunganId={Number(id)} />;
}
