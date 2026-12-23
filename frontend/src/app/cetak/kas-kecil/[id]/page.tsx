import { CetakKasKecil } from "@/features/akuntansi/cetak-kas-kecil";

/** /cetak/kas-kecil/123 — 123 = id pengisian kembali kas kecil */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakKasKecil id={Number(id)} />;
}
