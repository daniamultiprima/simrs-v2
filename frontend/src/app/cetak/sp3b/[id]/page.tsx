import { CetakSp3b } from "@/features/blu/cetak-sap";

/** Cetak SP3B (Surat Permintaan Pengesahan Pendapatan, Belanja & Pembiayaan). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakSp3b id={Number(id)} />;
}
