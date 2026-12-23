import { CetakNeracaLimbah } from "@/features/limbah-b3/cetak-neraca";

/** /cetak/neraca-limbah-b3/2026-S2 — neraca limbah B3 per semester (bahan pelaporan SPEED). */
export default async function Page({ params }: { params: Promise<{ periode: string }> }) {
  const { periode } = await params;
  return <CetakNeracaLimbah periode={decodeURIComponent(periode)} />;
}
