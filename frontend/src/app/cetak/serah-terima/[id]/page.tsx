import { CetakSerahTerima } from "@/features/serah-terima/cetak-serah-terima";

/** /cetak/serah-terima/<serah_terima_id> */
export default async function Page({ params }: PageProps<"/cetak/serah-terima/[id]">) {
  const { id } = await params;
  return <CetakSerahTerima id={Number(id)} />;
}
