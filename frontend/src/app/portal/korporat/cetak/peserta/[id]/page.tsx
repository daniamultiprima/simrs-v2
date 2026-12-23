import type { Metadata } from "next";
import { CetakPesertaKorporat } from "@/features/mcu-korporat/korporat-cetak";

export const metadata: Metadata = { title: "Cetak Hasil MCU" };

/** /portal/korporat/cetak/peserta/123?mode=sertifikat|hasil */
export default async function Page({ params, searchParams }: PageProps<"/portal/korporat/cetak/peserta/[id]">) {
  const { id } = await params;
  const { mode } = await searchParams;
  return <CetakPesertaKorporat id={Number(id)} mode={mode === "hasil" ? "hasil" : "sertifikat"} />;
}
