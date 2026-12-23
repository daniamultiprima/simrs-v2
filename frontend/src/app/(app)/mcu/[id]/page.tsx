import type { Metadata } from "next";
import { McuDetail } from "@/features/mcu/mcu-detail";

export const metadata: Metadata = { title: "Peserta MCU" };

export default async function Page({ params }: PageProps<"/mcu/[id]">) {
  const { id } = await params;
  return <McuDetail id={Number(id)} />;
}
