import type { Metadata } from "next";
import { CpptPrint } from "@/features/rme/print/print-docs";

export const metadata: Metadata = { title: "Cetak CPPT" };

export default async function Page({ params }: PageProps<"/cetak/cppt/[id]">) {
  const { id } = await params;
  return <CpptPrint id={Number(id)} />;
}
