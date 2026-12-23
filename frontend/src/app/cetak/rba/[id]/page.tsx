import { CetakRba } from "@/features/anggaran/cetak-rba";

/** Cetak RBA / RKAP satu versi anggaran. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakRba id={Number(id)} />;
}
