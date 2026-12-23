import type { Metadata } from "next";
import { KunjunganWorkspace } from "@/features/rme/workspace/kunjungan-workspace";

export const metadata: Metadata = { title: "Rekam Medis" };

/** /kunjungan/123 — ruang kerja rekam medis elektronik satu kunjungan. */
export default async function Page({ params }: PageProps<"/kunjungan/[id]">) {
  const { id } = await params;
  return <KunjunganWorkspace id={Number(id)} />;
}
