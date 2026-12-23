import { TiketAntreanPrint } from "@/features/pendaftaran/print-pages";

/** /cetak/tiket-antrean/<antreanId> — cetak ulang tiket antrean (80 mm). */
export default async function Page({ params }: PageProps<"/cetak/tiket-antrean/[id]">) {
  const { id } = await params;
  return <TiketAntreanPrint id={Number(id)} />;
}
