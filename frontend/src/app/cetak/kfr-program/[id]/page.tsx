import { CetakProgramKfr } from "@/features/rehab-medik/cetak-program";

/** /cetak/kfr-program/<program_id> — lembar program terapi & catatan sesi */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakProgramKfr id={Number(id)} />;
}
