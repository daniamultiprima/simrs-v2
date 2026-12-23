import type { Metadata } from "next";
import { TriasePrint } from "@/features/rme/print/print-docs";

export const metadata: Metadata = { title: "Cetak Triase" };

export default async function Page({ params }: PageProps<"/cetak/triase/[id]">) {
  const { id } = await params;
  return <TriasePrint id={Number(id)} />;
}
