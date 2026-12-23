import { CetakHasilLanjut } from "@/features/penunjang/cetak-hasil-lanjut";

export default async function Page({ params }: PageProps<"/cetak/hasil-mikro/[id]">) {
  const { id } = await params;
  return <CetakHasilLanjut id={Number(id)} jenis="MIKRO" />;
}
