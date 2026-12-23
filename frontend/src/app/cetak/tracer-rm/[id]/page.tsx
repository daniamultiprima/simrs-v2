import { CetakTracer } from "@/features/retensi-rm/cetak-tracer";

/** /cetak/tracer-rm/<peminjaman_id> */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakTracer id={Number(id)} />;
}
