"use client";

/** Halaman estimasi baru. */
import { PageHeader } from "@/components/ui/card";
import { EstimasiForm } from "./estimasi-form";

export function EstimasiBaru() {
  return (
    <div className="space-y-4">
      <PageHeader title="Estimasi biaya baru" description="Susun perkiraan biaya sebelum layanan dari tarif & kontrak penjamin yang berlaku." />
      <EstimasiForm />
    </div>
  );
}
