import type { Metadata } from "next";
import { KebutuhanPerawatPage } from "@/features/serah-terima/kebutuhan-perawat-page";

export const metadata: Metadata = { title: "Kebutuhan Tenaga Perawat" };

export default function Page() {
  return <KebutuhanPerawatPage />;
}
