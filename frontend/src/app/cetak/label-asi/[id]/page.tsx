import { CetakLabelAsi } from "@/features/asi-perah/cetak-label-asi";

/** /cetak/label-asi/<kantongId> — label kantong ASI perah (barcode No. label, bayi, ibu, waktu perah, kedaluwarsa). */
export default async function Page({ params }: PageProps<"/cetak/label-asi/[id]">) {
  const { id } = await params;
  return <CetakLabelAsi id={Number(id)} />;
}
