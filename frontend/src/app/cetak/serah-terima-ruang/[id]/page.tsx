import { CetakSerahTerimaRuang } from "@/features/serah-terima/cetak-serah-terima";

/** /cetak/serah-terima-ruang/<unit_id>?tanggal=YYYY-MM-DD&shift_id=<id> */
export default async function Page({ params }: PageProps<"/cetak/serah-terima-ruang/[id]">) {
  const { id } = await params;
  return <CetakSerahTerimaRuang unitId={Number(id)} />;
}
