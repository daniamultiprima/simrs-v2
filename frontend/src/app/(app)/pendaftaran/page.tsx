import type { Metadata } from "next";
import { PendaftaranListPage } from "@/features/pendaftaran/pendaftaran-list-page";

export const metadata: Metadata = { title: "Pendaftaran" };

export default function Page() {
  return <PendaftaranListPage />;
}
