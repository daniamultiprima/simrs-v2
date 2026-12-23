import type { Metadata } from "next";
import { ResumePrint } from "@/features/rme/print/print-docs";

export const metadata: Metadata = { title: "Cetak Resume Medis" };

export default async function Page({ params }: PageProps<"/cetak/resume/[id]">) {
  const { id } = await params;
  return <ResumePrint id={Number(id)} />;
}
