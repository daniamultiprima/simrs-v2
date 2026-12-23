import { SlipPeriodePrint } from "@/features/penggajian/slip-print";

/** Cetak semua slip satu periode (satu slip per halaman). */
export default async function Page({ params }: PageProps<"/cetak/slip-gaji-periode/[id]">) {
  const { id } = await params;
  return <SlipPeriodePrint periodeId={Number(id)} />;
}
