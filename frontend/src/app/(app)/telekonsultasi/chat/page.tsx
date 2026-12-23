import type { Metadata } from "next";
import { ChatInboxPage } from "@/features/telekonsultasi/chat/chat-inbox-page";

export const metadata: Metadata = { title: "Chat Telekonsultasi" };

/** /telekonsultasi/chat?sesi=ID — kotak chat dokter (izin halaman mewarisi /telekonsultasi). */
export default function Page() {
  return <ChatInboxPage />;
}
