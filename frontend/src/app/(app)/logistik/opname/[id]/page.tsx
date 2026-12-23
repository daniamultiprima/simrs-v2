import type { Metadata } from "next";
import { LembarOpname } from "@/features/logistik/opname-page";

export const metadata: Metadata = { title: "Lembar Stock Opname" };

/** /logistik/opname/12 — 12 = id sesi opname */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LembarOpname id={Number(id)} />;
}
