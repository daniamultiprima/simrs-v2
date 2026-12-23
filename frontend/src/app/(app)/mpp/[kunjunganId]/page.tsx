import type { Metadata } from "next";
import { MppDetailPage } from "@/features/mpp/mpp-detail-page";

export const metadata: Metadata = { title: "Kasus MPP" };

export default async function Page({ params }: PageProps<"/mpp/[kunjunganId]">) {
  const { kunjunganId } = await params;
  return <MppDetailPage kunjunganId={Number(kunjunganId)} />;
}
