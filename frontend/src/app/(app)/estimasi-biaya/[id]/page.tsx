import type { Metadata } from "next";
import { EstimasiDetail } from "@/features/estimasi-biaya/estimasi-detail";

export const metadata: Metadata = { title: "Estimasi Biaya" };

export default async function Page({ params }: PageProps<"/estimasi-biaya/[id]">) {
  const { id } = await params;
  return <EstimasiDetail id={Number(id)} />;
}
