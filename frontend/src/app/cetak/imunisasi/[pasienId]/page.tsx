import { KartuImunisasiPrint } from "@/features/imunisasi/cetak-kartu-imunisasi";

/** /cetak/imunisasi/<pasienId> — kartu / sertifikat imunisasi anak. */
export default async function Page({ params }: { params: Promise<{ pasienId: string }> }) {
  const { pasienId } = await params;
  return <KartuImunisasiPrint pasienId={Number(pasienId)} />;
}
