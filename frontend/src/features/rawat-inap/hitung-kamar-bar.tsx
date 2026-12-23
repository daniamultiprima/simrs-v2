"use client";

/**
 * Biaya kamar rawat inap baru dihitung saat admisi, pindah bed, dan pulang.
 * Selama pasien masih dirawat, tombol ini menghitung ulang biaya kamar s.d.
 * sekarang (POST /rawat-inap/:kid/hitung-kamar) agar tagihan berjalan akurat.
 */
import { toast } from "sonner";
import { Calculator } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { rupiah } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { useRawatInapMutations } from "./api";

export function HitungKamarBar({ kunjunganId }: { kunjunganId: number }) {
  const { hitungKamar } = useRawatInapMutations();
  const hitung = async () => {
    try {
      const r = await hitungKamar.mutateAsync(kunjunganId);
      toast.success(`Biaya kamar diperbarui: ${r.total_hari} hari · ${rupiah(r.total_biaya)}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-2/60 px-3 py-2 text-sm">
      <span className="text-muted">Biaya kamar dihitung s.d. waktu perhitungan terakhir (final saat pasien pulang).</span>
      <Button size="sm" variant="outline" icon={<Calculator />} loading={hitungKamar.isPending} onClick={hitung}>
        Hitung biaya kamar s.d. sekarang
      </Button>
    </div>
  );
}
