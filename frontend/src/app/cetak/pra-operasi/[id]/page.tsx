import type { Metadata } from "next";
import { CetakPraOperasi } from "@/features/kamar-operasi/cetak-pra-operasi";

export const metadata: Metadata = { title: "Cetak Checklist Pra-Operasi" };

/** /cetak/pra-operasi/<jadwalOperasiId> — checklist persiapan pra-operasi & serah terima ruangan → OK. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakPraOperasi id={Number(id)} />;
}
