import type { Metadata } from "next";
import { PortalSuratDetail } from "@/features/portal/portal-records";

export const metadata: Metadata = { title: "Surat Keterangan" };

export default async function Page({ params }: PageProps<"/portal/surat/[id]">) {
  const { id } = await params;
  return <PortalSuratDetail id={Number(id)} />;
}
