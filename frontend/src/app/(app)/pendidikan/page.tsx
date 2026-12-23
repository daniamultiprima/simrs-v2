import type { Metadata } from "next";
import { PendidikanPage } from "@/features/pendidikan/pendidikan-page";

export const metadata: Metadata = { title: "Pendidikan Klinik" };

export default function Page() {
  return <PendidikanPage />;
}
