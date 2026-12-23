import type { Metadata } from "next";
import { PortalEdukasiDetail } from "@/features/portal/portal-lanjutan";

export const metadata: Metadata = { title: "Materi Edukasi" };

export default async function Page({ params }: PageProps<"/portal/edukasi/[id]">) {
  const { id } = await params;
  return <PortalEdukasiDetail id={Number(id)} />;
}
