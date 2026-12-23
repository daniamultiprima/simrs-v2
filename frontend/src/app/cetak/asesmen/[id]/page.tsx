import type { Metadata } from "next";
import { AsesmenPrint } from "@/features/rme/print/print-docs";

export const metadata: Metadata = { title: "Cetak Asesmen" };

export default async function Page({ params }: PageProps<"/cetak/asesmen/[id]">) {
  const { id } = await params;
  return <AsesmenPrint id={Number(id)} />;
}
