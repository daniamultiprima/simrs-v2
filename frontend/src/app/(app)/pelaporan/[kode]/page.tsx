import { PelaporanPage } from "@/features/pelaporan/pelaporan-pages";

/** /pelaporan/RL3.1 — laporan RL per periode. */
export default async function Page({ params }: PageProps<"/pelaporan/[kode]">) {
  const { kode } = await params;
  return <PelaporanPage kode={decodeURIComponent(kode)} />;
}
