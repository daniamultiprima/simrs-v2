import type { Metadata } from "next";
import { PortalHasilDetail } from "@/features/portal/portal-records";

export const metadata: Metadata = { title: "Detail Hasil" };

export default async function Page({ params }: PageProps<"/portal/hasil/[id]">) {
  const { id } = await params;
  return <PortalHasilDetail id={Number(id)} />;
}
