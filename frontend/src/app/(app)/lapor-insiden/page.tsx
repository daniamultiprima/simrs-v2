import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/card";
import { LaporInsidenForm } from "@/features/mutu/lapor-insiden-form";

export const metadata: Metadata = { title: "Lapor Insiden" };

/** Semua petugas yang login dapat melapor (budaya keselamatan pasien). */
export default function Page() {
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Lapor Insiden" description="Laporkan setiap insiden atau kondisi berbahaya sesegera mungkin. Identitas Anda dapat dirahasiakan." />
      <LaporInsidenForm />
    </div>
  );
}
