import type { Metadata } from "next";
import { PortalTagihanDetail } from "@/features/portal/portal-records";

export const metadata: Metadata = { title: "Rincian Tagihan" };

export default async function Page({ params }: PageProps<"/portal/tagihan/[id]">) {
  const { id } = await params;
  return <PortalTagihanDetail id={Number(id)} />;
}
