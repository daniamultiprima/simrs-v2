"use client";

/**
 * Kartu "Terbitkan SEP" di layar sukses pendaftaran (pasien JKN).
 * Membuka form SEP yang sudah terisi otomatis dari kunjungan.
 */
import { useState } from "react";
import { FileBadge, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SepFormDialog } from "./sep-form";

export function SepQuickCreate({ kunjunganId }: { kunjunganId: number }) {
  const [open, setOpen] = useState(false);
  const [sep, setSep] = useState<{ noSep: string; dokumen_id: number } | null>(null);
  return (
    <div className="mt-5 rounded-xl border border-primary-200 bg-primary-soft p-4 text-left dark:border-primary-800">
      {sep ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-muted">No. SEP</p>
            <p className="tabular text-lg font-extrabold">{sep.noSep}</p>
          </div>
          <Button size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/sep/${sep.dokumen_id}`, "_blank")}>
            Cetak SEP
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            <b>Pasien JKN.</b> Terbitkan SEP sekarang agar pelayanan dijamin BPJS.
          </p>
          <Button size="sm" icon={<FileBadge />} onClick={() => setOpen(true)}>
            Terbitkan SEP
          </Button>
        </div>
      )}
      <SepFormDialog open={open} onOpenChange={setOpen} kunjunganId={kunjunganId} onCreated={setSep} />
    </div>
  );
}
