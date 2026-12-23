import { CetakSep } from "@/features/bpjs/cetak-sep";

export default async function Page({ params }: PageProps<"/cetak/sep/[id]">) {
  const { id } = await params;
  return <CetakSep id={Number(id)} />;
}
