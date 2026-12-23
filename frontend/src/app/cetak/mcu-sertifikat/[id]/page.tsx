import { CetakMcu } from "@/features/mcu/cetak-mcu";

export default async function Page({ params }: PageProps<"/cetak/mcu-sertifikat/[id]">) {
  const { id } = await params;
  return <CetakMcu id={Number(id)} mode="sertifikat" />;
}
