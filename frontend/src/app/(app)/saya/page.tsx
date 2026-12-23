import type { Metadata } from "next";
import { SayaPage } from "@/features/sdm/saya-page";

export const metadata: Metadata = { title: "Layanan Mandiri Pegawai" };
export default function Page() {
  return <SayaPage />;
}
