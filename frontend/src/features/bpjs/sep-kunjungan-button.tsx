"use client";

/**
 * Tombol SEP pada ruang kerja kunjungan JKN:
 *  - belum ber-SEP  → "Terbitkan SEP" (form SEP terisi dari kunjungan; RI memakai SPRI)
 *  - sudah ber-SEP  → "Cetak SEP" (salinan lokal dokumen SEP)
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileBadge, Printer } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { SepFormDialog } from "./sep-form";
import { useDokumenBpjs } from "./api";

export function SepKunjunganButton({ kunjunganId, noSep, size = "sm" }: { kunjunganId: number; noSep?: string | null; size?: "xs" | "sm" | "md" }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  // Daftar dokumen BPJS hanya untuk peran ber-izin (server: bpjs.lihat / pendaftaran.lihat / klaim.lihat) —
  // perawat di ruang kerja RME tidak memicu 403 berulang.
  const dok = useDokumenBpjs({ jenis: "SEP", kunjungan_id: kunjunganId }, { enabled: can("bpjs.lihat", "pendaftaran.lihat", "klaim.lihat") });
  const dokumenId = dok.data?.data?.find((d) => d.status !== "DIHAPUS")?.id;

  if (noSep) {
    if (!dokumenId) return null; // SEP dibuat di luar SIMRS → tidak ada salinan lokal untuk dicetak
    return (
      <Button size={size} variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/sep/${dokumenId}`, "_blank")} title={`SEP ${noSep}`}>
        Cetak SEP
      </Button>
    );
  }
  if (!can("bpjs.sep", "pendaftaran.ubah")) return null;
  return (
    <>
      <Button size={size} variant="outline" icon={<FileBadge />} onClick={() => setOpen(true)}>
        Terbitkan SEP
      </Button>
      <SepFormDialog
        open={open}
        onOpenChange={setOpen}
        kunjunganId={kunjunganId}
        onCreated={() => {
          qc.invalidateQueries({ queryKey: ["bpjs", "dokumen"] });
          qc.invalidateQueries({ queryKey: ["kunjungan"] });
        }}
      />
    </>
  );
}
