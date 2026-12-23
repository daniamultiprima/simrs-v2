import type { Metadata } from "next";
import { PortalTeleChat } from "@/features/portal/portal-tele-chat";

export const metadata: Metadata = { title: "Chat Dokter" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PortalTeleChat id={Number(id)} />;
}
