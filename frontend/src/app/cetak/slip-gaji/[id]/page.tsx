import { SlipPrint } from "@/features/penggajian/slip-print";

/** Cetak satu slip gaji (rahasia — dicek di server). */
export default async function Page({ params }: PageProps<"/cetak/slip-gaji/[id]">) {
  const { id } = await params;
  return <SlipPrint id={Number(id)} />;
}
