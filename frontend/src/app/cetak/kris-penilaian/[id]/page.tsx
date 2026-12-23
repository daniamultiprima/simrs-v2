import { CetakPenilaianKris } from "@/features/kris/cetak-penilaian";

/** /cetak/kris-penilaian/12 — lembar penilaian 12 kriteria KRIS satu kamar. */
export default async function Page({ params }: PageProps<"/cetak/kris-penilaian/[id]">) {
  const { id } = await params;
  return <CetakPenilaianKris id={Number(id)} />;
}
