import type { Metadata } from "next";
import { CetakTagihanKorporat } from "@/features/mcu-korporat/korporat-cetak";

export const metadata: Metadata = { title: "Cetak Rincian Tagihan" };

export default async function Page({ params }: PageProps<"/portal/korporat/cetak/tagihan/[id]">) {
  const { id } = await params;
  return <CetakTagihanKorporat id={Number(id)} />;
}
