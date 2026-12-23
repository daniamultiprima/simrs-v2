import { CetakTugasAmbulans } from "@/features/ambulans/cetak-tugas";

/** /cetak/ambulans-tugas/12 — surat tugas & SPJ perjalanan ambulans. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakTugasAmbulans id={Number(id)} />;
}
