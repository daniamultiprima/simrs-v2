import { CetakSerahTerimaJenazah } from "@/features/jenazah/cetak-serah-terima";

/** /cetak/serah-terima-jenazah/<jenazah_id> */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakSerahTerimaJenazah id={Number(id)} />;
}
