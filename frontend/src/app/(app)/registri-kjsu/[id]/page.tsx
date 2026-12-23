import type { Metadata } from "next";
import { RegistriDetail } from "@/features/registri-kjsu/registri-detail";

export const metadata: Metadata = { title: "Kasus Registri KJSU" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RegistriDetail id={Number(id)} />;
}
