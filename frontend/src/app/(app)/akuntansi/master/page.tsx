import type { Metadata } from "next";
import { MasterAkuntansiPage } from "@/features/akuntansi/master-page";

export const metadata: Metadata = { title: "Master Akuntansi" };

export default function Page() {
  return <MasterAkuntansiPage />;
}
