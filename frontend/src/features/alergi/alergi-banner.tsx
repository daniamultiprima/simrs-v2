"use client";

/**
 * BANNER ALERGI di kepala pasien (ruang kerja RME & detail pasien) — dibaca dari data TERSTRUKTUR:
 *   merah  : ada alergi berlaku (zat + reaksi; tanda kritis & belum terverifikasi)
 *   hijau  : "Tidak ada alergi diketahui" (kajian NKA)
 *   kuning : status alergi belum dikaji
 * Klik → laci berisi panel alergi lengkap (tambah/ubah/verifikasi).
 *
 * Tanpa izin baca alergi atau saat gagal memuat → jatuh ke ringkasan teks `pasien.alergi`
 * (perilaku lama) agar peringatan TIDAK pernah hilang.
 */
import { lazy, Suspense, useState, type ReactNode } from "react";
import { ChevronRight, CircleCheck, ShieldAlert, TriangleAlert } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/cn";
import { Drawer } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/feedback";
import { alergiBerlaku, alergiKritis, teksAlergi, useAlergiPasien } from "./api";
import { IZIN_LIHAT_ALERGI } from "./izin";

// Panel lengkap (form, combobox obat, dialog status) hanya diunduh saat laci dibuka.
const AlergiPanel = lazy(() => import("./alergi-panel").then((m) => ({ default: m.AlergiPanel })));

export function AlergiBanner({ pasienId, fallback, kunjunganId, className }: { pasienId: number; fallback?: string | null; kunjunganId?: number | null; className?: string }) {
  const { can } = useAuth();
  const bolehLihat = can(...IZIN_LIHAT_ALERGI);
  const q = useAlergiPasien(pasienId, bolehLihat);
  const [buka, setBuka] = useState(false);

  const bar = "flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold";
  let isi: ReactNode;

  if (!bolehLihat || q.isError || (q.isLoading && fallback)) {
    // Fallback: ringkasan teks lama (selalu tampil merah bila ada).
    if (!fallback) return null;
    return (
      <div className={cn(bar, "bg-danger text-white", className)} role="alert">
        <TriangleAlert className="size-4 shrink-0" /> ALERGI: {fallback}
      </div>
    );
  }
  if (q.isLoading || !q.data) return null;

  const { items, kajian } = q.data;
  const berlaku = items.filter(alergiBerlaku);
  const kritis = berlaku.some(alergiKritis);
  const belumVerif = berlaku.filter((a) => a.status_verifikasi === "BELUM_TERKONFIRMASI").length;

  if (berlaku.length) {
    isi = (
      <button type="button" onClick={() => setBuka(true)} className={cn(bar, "bg-danger text-white hover:brightness-95", className)} role="alert" aria-label="Alergi pasien — buka rincian">
        {kritis ? <ShieldAlert className="size-4 shrink-0" /> : <TriangleAlert className="size-4 shrink-0" />}
        <span className="min-w-0 flex-1">
          ALERGI: {berlaku.map(teksAlergi).join(" · ")}
          {kritis && <span className="ml-2 rounded-md bg-white/20 px-1.5 py-0.5 text-[11px] uppercase tracking-wide">Kritis</span>}
          {belumVerif > 0 && <span className="ml-2 rounded-md bg-white/20 px-1.5 py-0.5 text-[11px]">{belumVerif} belum terverifikasi</span>}
        </span>
        <ChevronRight className="size-4 shrink-0" />
      </button>
    );
  } else if (kajian) {
    isi = (
      <button type="button" onClick={() => setBuka(true)} className={cn(bar, "bg-success-soft text-success hover:brightness-95", className)}>
        <CircleCheck className="size-4 shrink-0" />
        <span className="flex-1">Tidak ada alergi yang diketahui (NKA)</span>
        <ChevronRight className="size-4 shrink-0" />
      </button>
    );
  } else {
    isi = (
      <button type="button" onClick={() => setBuka(true)} className={cn(bar, "bg-warning-soft text-warning hover:brightness-95", className)}>
        <TriangleAlert className="size-4 shrink-0" />
        <span className="flex-1">Status alergi belum dikaji{can("alergi.catat") ? " — klik untuk mengkaji" : ""}</span>
        <ChevronRight className="size-4 shrink-0" />
      </button>
    );
  }

  return (
    <>
      {isi}
      <Drawer open={buka} onOpenChange={setBuka} title="Alergi pasien" description="Data alergi terstruktur — dipakai CDSS resep & SATUSEHAT." width="max-w-3xl">
        {buka && (
          <Suspense fallback={<Spinner />}>
            <AlergiPanel pasienId={pasienId} kunjunganId={kunjunganId} bare />
          </Suspense>
        )}
      </Drawer>
    </>
  );
}
