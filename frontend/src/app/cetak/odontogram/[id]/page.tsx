import { CetakOdontogram } from "@/features/odontogram/cetak-odontogram";

/** /cetak/odontogram/<pemeriksaan_id> */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakOdontogram id={Number(id)} />;
}
