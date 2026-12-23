import type { Metadata } from "next";
import { PasienTanpaNikPage } from "@/features/satusehat/pasien-tanpa-nik-page";

export const metadata: Metadata = { title: "Pasien tanpa NIK (MPI)" };

export default function Page() {
  return <PasienTanpaNikPage />;
}
