import type { Metadata } from "next";
import { PasienSayaPage } from "@/features/aplikasi-petugas/pasien-saya-page";

export const metadata: Metadata = { title: "Pasien Saya" };

export default function Page() {
  return <PasienSayaPage />;
}
