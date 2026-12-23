import type { Metadata } from "next";
import { DokumentasiCepatPage } from "@/features/rme/dokumentasi-cepat/kelola-page";

export const metadata: Metadata = { title: "Templat & Resep Favorit" };

export default function Page() {
  return <DokumentasiCepatPage />;
}
