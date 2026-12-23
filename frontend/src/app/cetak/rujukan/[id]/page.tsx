import { CetakRujukan } from "@/features/rujukan/cetak-rujukan";

/** /cetak/rujukan/123 — surat rujukan / rujuk balik. */
export default async function Page({ params }: PageProps<"/cetak/rujukan/[id]">) {
  const { id } = await params;
  return <CetakRujukan id={Number(id)} />;
}
