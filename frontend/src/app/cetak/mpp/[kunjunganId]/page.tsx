import { CetakMpp } from "@/features/mpp/cetak-mpp";

/** /cetak/mpp/12 — Formulir A & B Manajer Pelayanan Pasien untuk kunjungan rawat inap 12. */
export default async function Page({ params }: PageProps<"/cetak/mpp/[kunjunganId]">) {
  const { kunjunganId } = await params;
  return <CetakMpp kunjunganId={Number(kunjunganId)} />;
}
