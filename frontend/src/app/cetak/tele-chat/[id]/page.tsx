import type { Metadata } from "next";
import { TeleTranskripPrint } from "@/features/telekonsultasi/chat/chat-transkrip";

export const metadata: Metadata = { title: "Cetak Transkrip Telekonsultasi" };

/** /cetak/tele-chat/[kunjunganId] — transkrip chat telekonsultasi kunjungan (bagian rekam medis). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeleTranskripPrint id={Number(id)} />;
}
