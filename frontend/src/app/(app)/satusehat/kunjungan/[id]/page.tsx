import { KunjunganSatusehatPage } from "@/features/satusehat/kunjungan-detail";

/** /satusehat/kunjungan/123 — detail pengiriman satu kunjungan. */
export default async function Page({ params }: PageProps<"/satusehat/kunjungan/[id]">) {
  const { id } = await params;
  return <KunjunganSatusehatPage id={Number(id)} />;
}
