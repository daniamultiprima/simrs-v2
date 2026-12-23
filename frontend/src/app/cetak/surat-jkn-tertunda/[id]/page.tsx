import { CetakSuratJknTertunda } from "@/features/kontrak/cetak-surat-jkn-tertunda";

/** /cetak/surat-jkn-tertunda/12 — 12 = id data JKN tertunda */
export default async function Page({ params }: PageProps<"/cetak/surat-jkn-tertunda/[id]">) {
  const { id } = await params;
  return <CetakSuratJknTertunda id={Number(id)} />;
}
