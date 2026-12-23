import { CetakHasil } from "@/features/penunjang/cetak-hasil";

export default async function Page({ params }: PageProps<"/cetak/hasil-radiologi/[id]">) {
  const { id } = await params;
  return <CetakHasil id={Number(id)} jenis="RADIOLOGI" />;
}
