import type { Metadata } from "next";
import { ResumeEnPrint } from "@/features/cetak-inggris/resume-en";

export const metadata: Metadata = { title: "Medical Summary (English)" };

/** /cetak/resume-en/123 — 123 = id kunjungan. Resume medis berbahasa Inggris (pasien WNA, atas permintaan). */
export default async function Page({ params }: PageProps<"/cetak/resume-en/[id]">) {
  const { id } = await params;
  return <ResumeEnPrint id={Number(id)} />;
}
