import type { Metadata } from "next";
import { CetakRingkasanMasukKeluar } from "@/features/dokumen/cetak-rm1";

export const metadata: Metadata = { title: "Cetak Ringkasan Masuk & Keluar" };

/** /cetak/ringkasan-masuk-keluar/<kunjunganId> — RM 1 rawat inap. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakRingkasanMasukKeluar id={Number(id)} />;
}
