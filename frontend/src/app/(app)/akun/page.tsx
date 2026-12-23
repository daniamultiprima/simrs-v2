import type { Metadata } from "next";
import { ProfilPage } from "@/features/pengguna/profil-page";

export const metadata: Metadata = { title: "Profil Saya" };

export default function Page() {
  return <ProfilPage />;
}
