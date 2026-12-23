import type { Metadata } from "next";
import { CetakChecklistOperasi } from "@/features/dokumen/cetak-checklist-operasi";

export const metadata: Metadata = { title: "Cetak Checklist Keselamatan Operasi" };

/** /cetak/checklist-operasi/<jadwalOperasiId> — WHO Surgical Safety Checklist (Sign In · Time Out · Sign Out). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakChecklistOperasi id={Number(id)} />;
}
