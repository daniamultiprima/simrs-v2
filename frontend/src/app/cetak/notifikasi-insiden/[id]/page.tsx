import { CetakNotifikasiInsiden } from "@/features/pelindungan-data/cetak";

export default async function Page({ params, searchParams }: PageProps<"/cetak/notifikasi-insiden/[id]">) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  return <CetakNotifikasiInsiden id={Number(id)} tujuan={sp.tujuan === "LEMBAGA" ? "LEMBAGA" : "SUBJEK"} />;
}
