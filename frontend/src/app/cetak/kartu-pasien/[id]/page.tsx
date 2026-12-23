import { KartuPasienPrint } from "@/features/pendaftaran/print-pages";

/** /cetak/kartu-pasien/<pasienId> — kartu berobat (ukuran KTP) + label rekam medis. */
export default async function Page({ params }: PageProps<"/cetak/kartu-pasien/[id]">) {
  const { id } = await params;
  return <KartuPasienPrint id={Number(id)} />;
}
