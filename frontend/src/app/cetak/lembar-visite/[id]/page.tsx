import { CetakLembarVisite } from "@/features/visite/cetak-lembar-visite";

/** /cetak/lembar-visite/<kunjungan_id> */
export default async function Page({ params }: PageProps<"/cetak/lembar-visite/[id]">) {
  const { id } = await params;
  return <CetakLembarVisite kunjunganId={Number(id)} />;
}
