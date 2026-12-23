import { PegawaiDetailPage } from "@/features/sdm/pegawai-detail-page";

export default async function Page({ params }: PageProps<"/sdm/pegawai/[id]">) {
  const { id } = await params;
  return <PegawaiDetailPage id={Number(id)} />;
}
