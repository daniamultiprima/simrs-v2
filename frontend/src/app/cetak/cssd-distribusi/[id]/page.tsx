import { CetakDistribusiCssd } from "@/features/cssd/cetak-distribusi";

/** /cetak/cssd-distribusi/12 — bukti serah terima paket steril ke unit. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakDistribusiCssd id={Number(id)} />;
}
