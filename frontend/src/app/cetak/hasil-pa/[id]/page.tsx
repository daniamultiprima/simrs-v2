import { CetakHasilLanjut } from "@/features/penunjang/cetak-hasil-lanjut";

export default async function Page({ params }: PageProps<"/cetak/hasil-pa/[id]">) {
  const { id } = await params;
  return <CetakHasilLanjut id={Number(id)} jenis="PA" />;
}
