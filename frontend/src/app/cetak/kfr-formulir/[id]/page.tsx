import { CetakFormulirKfr } from "@/features/rehab-medik/cetak-formulir-kfr";

/** /cetak/kfr-formulir/<program_id>?sesi=<sesi_id> — Lembar Formulir Rawat Jalan KFR (BPJS) */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const sesi = typeof sp.sesi === "string" ? Number(sp.sesi) : null;
  return <CetakFormulirKfr id={Number(id)} sesiId={sesi} />;
}
