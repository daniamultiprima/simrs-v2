import type { Metadata } from "next";
import { PenelitianPage } from "@/features/penelitian/penelitian-page";

export const metadata: Metadata = { title: "Registrasi Penelitian" };

export default function Page() {
  return <PenelitianPage />;
}
