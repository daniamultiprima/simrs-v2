"use client";

/**
 * PEMBANDING ESTIMASI vs BIAYA BERJALAN — ditampilkan di drawer kasir untuk kunjungan yang
 * memiliki estimasi tertaut (DISETUJUI / DITERBITKAN). Tidak tampil bila tidak ada estimasi
 * (kecuali ada estimasi pasien yang belum ditautkan → ajakan menautkan).
 */
import Link from "next/link";
import { Calculator } from "lucide-react";
import { rupiah } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Badge, type Tone } from "@/components/ui/badge";
import { rentang } from "./hasil-view";
import { LABEL_SUMBER, usePembanding, type Pembanding } from "./api";

const LEVEL: Record<NonNullable<Pembanding["perbandingan"]>["level"], { label: string; tone: Tone; bar: string }> = {
  DI_BAWAH: { label: "Di bawah estimasi", tone: "info", bar: "bg-info" },
  DALAM_RENTANG: { label: "Dalam rentang estimasi", tone: "success", bar: "bg-success" },
  MENDEKATI: { label: "Mendekati batas atas", tone: "warning", bar: "bg-warning" },
  MELEWATI: { label: "Melewati estimasi", tone: "danger", bar: "bg-danger" },
};

export function PembandingEstimasiPanel({ kunjunganId }: { kunjunganId: number | null | undefined }) {
  const { can } = useAuth();
  const boleh = can("estimasi_biaya.lihat") || can("kasir.lihat");
  const q = usePembanding(kunjunganId, boleh);
  const d = q.data;
  if (!boleh || !d || q.error) return null;
  if (!d.estimasi) {
    if (!d.estimasi_belum_tertaut || !can("estimasi_biaya.buat")) return null;
    return (
      <div className="rounded-xl border border-dashed border-border p-3 text-sm">
        <p className="flex items-center gap-2 font-semibold">
          <Calculator className="size-4" /> Estimasi biaya belum ditautkan
        </p>
        <p className="text-muted">Pasien memiliki {d.estimasi_belum_tertaut} estimasi aktif yang belum ditautkan ke kunjungan ini.</p>
        <Link href="/estimasi-biaya" className="text-sm font-semibold text-primary-600 hover:underline">
          Buka daftar estimasi
        </Link>
      </div>
    );
  }
  const e = d.estimasi;
  const p = d.perbandingan!;
  const lv = LEVEL[p.level];
  const lebar = Math.min(100, Math.max(0, p.persen_maks ?? 0));
  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Calculator className="size-4" /> Estimasi vs biaya berjalan
        </p>
        <Badge tone={lv.tone}>{lv.label}</Badge>
      </div>
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <p className="text-xs text-muted">
            Estimasi{" "}
            <Link href={`/estimasi-biaya/${e.id}`} className="font-semibold text-primary-600 hover:underline">
              {e.no_estimasi}
            </Link>
            {e.status_efektif === "DISETUJUI" ? " (disetujui pasien)" : e.status_efektif === "KEDALUWARSA" ? " (kedaluwarsa)" : ""}
          </p>
          <p className="tabular font-semibold">{rentang(e.total_min, e.total_maks)}</p>
          <p className="text-xs text-muted">Bagian pasien {rentang(e.pasien_min, e.pasien_maks)}</p>
        </div>
        <div>
          <p className="text-xs text-muted">Biaya berjalan (tagihan)</p>
          <p className="tabular font-semibold">{rupiah(d.tagihan.total)}</p>
          <p className="text-xs text-muted">Bagian pasien saat ini {rupiah(d.tagihan.bagian_pasien)}</p>
        </div>
      </div>
      <div>
        <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={Math.round(lebar)} aria-valuemin={0} aria-valuemax={100} aria-label="Biaya berjalan terhadap batas atas estimasi">
          <div className={`h-full ${lv.bar}`} style={{ width: `${lebar}%` }} />
        </div>
        <p className="mt-1 text-xs text-muted">
          {p.persen_maks != null ? `${p.persen_maks}% dari batas atas estimasi` : "Batas atas estimasi Rp 0"}
          {p.selisih_maks > 0 ? ` — melebihi ${rupiah(p.selisih_maks)}; informasikan kepada pasien/keluarga.` : ""}
        </p>
      </div>
      {d.per_sumber.length > 0 && (
        <table className="w-full text-xs">
          <thead className="text-left text-muted">
            <tr>
              <th className="py-1">Kategori</th>
              <th className="py-1 text-right">Estimasi</th>
              <th className="py-1 text-right">Berjalan</th>
            </tr>
          </thead>
          <tbody>
            {d.per_sumber.map((s) => (
              <tr key={s.sumber} className="border-t border-border">
                <td className="py-1">{LABEL_SUMBER[s.sumber] ?? s.sumber}</td>
                <td className="tabular py-1 text-right">{rentang(s.estimasi_min, s.estimasi_maks)}</td>
                <td className={`tabular py-1 text-right ${s.berjalan > s.estimasi_maks ? "font-semibold text-danger" : ""}`}>{rupiah(s.berjalan)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
