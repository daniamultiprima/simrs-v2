import { KlaimDetailPage } from "@/features/klaim/klaim-detail-page";

export default async function Page({ params }: PageProps<"/klaim/[kunjunganId]">) {
  const { kunjunganId } = await params;
  return <KlaimDetailPage kunjunganId={Number(kunjunganId)} />;
}
