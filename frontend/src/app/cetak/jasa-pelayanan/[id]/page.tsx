import { CetakRekapJaspel } from "@/features/jaspel/cetak-rekap";

/** Cetak rekap distribusi jasa pelayanan satu periode gaji (rahasia — dicek di server). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakRekapJaspel periodeId={Number(id)} />;
}
