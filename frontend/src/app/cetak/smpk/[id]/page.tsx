import { CetakSmpk } from "@/features/smpk/cetak-smpk";

/** /cetak/smpk/:id — Sertifikat Medis Penyebab Kematian (format WHO, Playbook SMPK v1.5). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakSmpk id={Number(id)} />;
}
