import { PeriodeDetailPage } from "@/features/penggajian/periode-detail-page";

export default async function Page({ params }: PageProps<"/penggajian/[id]">) {
  const { id } = await params;
  return <PeriodeDetailPage id={Number(id)} />;
}
