import { CetakBeritaAcaraPemusnahan } from "@/features/retensi-rm/cetak-berita-acara";

/** /cetak/berita-acara-pemusnahan-rm/<usulan_id> */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakBeritaAcaraPemusnahan id={Number(id)} />;
}
