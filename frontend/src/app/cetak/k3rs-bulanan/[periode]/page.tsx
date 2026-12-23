import { CetakK3rsBulanan } from "@/features/mfk/cetak-k3rs-bulanan";

/** /cetak/k3rs-bulanan/2026-11 — Formulir 1 laporan bulanan K3RS (Permenkes 66/2016). */
export default async function Page({ params }: { params: Promise<{ periode: string }> }) {
  const { periode } = await params;
  return <CetakK3rsBulanan periode={periode} />;
}
