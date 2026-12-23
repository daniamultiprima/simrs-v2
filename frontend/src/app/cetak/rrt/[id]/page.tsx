import type { Metadata } from "next";
import { CetakRrt } from "@/features/rrt/cetak-rrt";

export const metadata: Metadata = { title: "Cetak Aktivasi RRT" };

/** /cetak/rrt/<id> — catatan aktivasi RRT / Code Blue. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakRrt id={Number(id)} />;
}
