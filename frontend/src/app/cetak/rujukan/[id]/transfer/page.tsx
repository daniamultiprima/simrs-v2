import { CetakTransfer } from "@/features/rujukan/cetak-transfer";

/** /cetak/rujukan/123/transfer — lembar transfer pasien antar-faskes + persetujuan rujukan. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakTransfer id={Number(id)} />;
}
