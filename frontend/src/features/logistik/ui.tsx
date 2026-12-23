"use client";

/**
 * Komponen bersama modul logistik: peta status, stepper alur, editor baris barang.
 */
import { Fragment, type ReactNode } from "react";
import { Check, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { rupiah } from "@/lib/format";
import type { Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";

export const STATUS_PR: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draf", tone: "neutral" },
  DIAJUKAN: { label: "Menunggu persetujuan", tone: "warning" },
  DISETUJUI: { label: "Disetujui", tone: "info" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  DIPROSES: { label: "Sebagian di-PO", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};

export const STATUS_PO: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draf", tone: "neutral" },
  DITERBITKAN: { label: "Terbit", tone: "info" },
  SEBAGIAN: { label: "Diterima sebagian", tone: "warning" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};

export const STATUS_PERMINTAAN_UNIT: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draf", tone: "neutral" },
  DIAJUKAN: { label: "Menunggu persetujuan", tone: "warning" },
  DISETUJUI: { label: "Disetujui", tone: "info" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  DIDISTRIBUSI: { label: "Dikirim", tone: "primary" },
  DITERIMA: { label: "Diterima", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};

export const STATUS_FAKTUR: Record<string, { label: string; tone: Tone }> = {
  BELUM_LUNAS: { label: "Belum lunas", tone: "warning" },
  SEBAGIAN: { label: "Dibayar sebagian", tone: "info" },
  LUNAS: { label: "Lunas", tone: "success" },
};

/**
 * Stepper horizontal untuk menunjukkan posisi dokumen dalam alur.
 * `gagal` → langkah terakhir ditandai merah (mis. DITOLAK / BATAL).
 */
export function Stepper({ steps, current, gagal }: { steps: string[]; current: number; gagal?: string | null }) {
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs font-semibold" aria-label="Tahapan">
      {steps.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <Fragment key={s}>
            {i > 0 && <li aria-hidden className={cn("h-px w-6", done || active ? "bg-primary-400" : "bg-border-strong")} />}
            <li className="flex items-center gap-1.5">
              <span
                className={cn(
                  "grid size-6 place-items-center rounded-full border text-[11px]",
                  done && "border-primary-600 bg-primary-600 text-white",
                  active && !gagal && "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300",
                  active && gagal && "border-danger bg-danger text-white",
                  !done && !active && "border-border-strong text-subtle",
                )}
              >
                {done ? <Check className="size-3.5" /> : active && gagal ? <X className="size-3.5" /> : i + 1}
              </span>
              <span className={cn(active ? "text-fg" : "text-muted")}>{active && gagal ? gagal : s}</span>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}

export type BarisBarang = { key: string; barang_id: number | null; label?: string; satuan?: string; qty: number | ""; harga?: number | ""; diskon_persen?: number | "" };

let seq = 0;
export const barisBaru = (): BarisBarang => ({ key: `b${++seq}`, barang_id: null, qty: "", harga: "", diskon_persen: "" });

/**
 * Editor daftar barang (pilih barang + jumlah, opsional harga & diskon).
 * Barang diambil dari master barang (obat/alkes/BMHP/non-medis).
 */
export function ItemEditor({
  rows,
  onChange,
  showHarga = false,
  showDiskon = false,
  hargaLabel = "Harga satuan",
  footer,
}: {
  rows: BarisBarang[];
  onChange: (rows: BarisBarang[]) => void;
  showHarga?: boolean;
  showDiskon?: boolean;
  hargaLabel?: string;
  footer?: ReactNode;
}) {
  const set = (key: string, patch: Partial<BarisBarang>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const dipakai = new Set(rows.map((r) => r.barang_id).filter(Boolean));
  const subtotal = (r: BarisBarang) => Number(r.qty || 0) * Number(r.harga || 0) * (1 - Number(r.diskon_persen || 0) / 100);

  return (
    <div className="space-y-2">
      <div className="hidden grid-cols-12 gap-2 px-1 text-xs font-semibold text-muted sm:grid">
        <span className={showHarga ? (showDiskon ? "col-span-4" : "col-span-5") : "col-span-8"}>Barang</span>
        <span className="col-span-2">Jumlah</span>
        {showHarga && <span className="col-span-2">{hargaLabel}</span>}
        {showDiskon && <span className="col-span-1">Disk %</span>}
        {showHarga && <span className="col-span-2 text-right">Subtotal</span>}
      </div>
      {rows.map((r) => (
        <div key={r.key} className="grid grid-cols-12 items-center gap-2 rounded-xl border border-border p-2 sm:border-0 sm:p-0">
          <div className={cn("col-span-12", showHarga ? (showDiskon ? "sm:col-span-4" : "sm:col-span-5") : "sm:col-span-8")}>
            <Combobox<number>
              endpoint="/master/barang/options"
              value={r.barang_id}
              initialLabel={r.label}
              onChange={(v, opt) => {
                if (v && dipakai.has(v) && v !== r.barang_id) return;
                set(r.key, { barang_id: v, label: opt?.label, satuan: (opt?.satuan as string) ?? "", harga: r.harga === "" && opt ? Number(opt.harga_beli ?? 0) || "" : r.harga });
              }}
              placeholder="Cari barang..."
              renderOption={(o) => (
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate">{o.label}</span>
                  <span className="shrink-0 text-xs text-subtle">{String(o.jenis ?? "")}</span>
                </span>
              )}
            />
          </div>
          <div className="col-span-5 sm:col-span-2">
            {/* Format Indonesia: "1.500" = seribu lima ratus, "12,5" = dua belas koma lima. */}
            <AngkaInput value={r.qty} onChange={(v) => set(r.key, { qty: v })} invalid={r.qty !== "" && !(Number(r.qty) > 0)} trailing={r.satuan} placeholder="0" aria-label="Jumlah" />
          </div>
          {showHarga && (
            <div className="col-span-7 sm:col-span-2">
              <UangInput desimal={2} value={r.harga ?? ""} onChange={(v) => set(r.key, { harga: v })} aria-label={hargaLabel} />
            </div>
          )}
          {showDiskon && (
            <div className="col-span-4 sm:col-span-1">
              <AngkaInput value={r.diskon_persen ?? ""} onChange={(v) => set(r.key, { diskon_persen: v })} invalid={r.diskon_persen !== "" && r.diskon_persen !== undefined && !(Number(r.diskon_persen) >= 0 && Number(r.diskon_persen) <= 100)} aria-label="Diskon %" />
            </div>
          )}
          {showHarga && <div className="tabular col-span-6 text-right text-sm font-semibold sm:col-span-2">{rupiah(subtotal(r))}</div>}
          <div className={cn("flex justify-end", showHarga ? "col-span-2 sm:col-span-1" : "col-span-7 sm:col-span-2")}>
            <Button variant="danger-ghost" size="icon-sm" onClick={() => onChange(rows.filter((x) => x.key !== r.key))} aria-label="Hapus baris" disabled={rows.length === 1}>
              <Trash2 />
            </Button>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <Button variant="outline" size="sm" icon={<Plus />} onClick={() => onChange([...rows, barisBaru()])}>
          Tambah barang
        </Button>
        {footer}
      </div>
    </div>
  );
}

/** Baris valid untuk dikirim ke server. */
export const barisValid = (rows: BarisBarang[]) => rows.filter((r) => r.barang_id && Number(r.qty) > 0);

/**
 * Pesan galat bila ada baris yang barangnya SUDAH dipilih tetapi jumlahnya kosong / 0.
 * Baris seperti itu dulu dibuang diam-diam oleh barisValid → barang hilang dari PR/PO/permintaan
 * tanpa peringatan. Pemanggil wajib menolak kirim bila fungsi ini mengembalikan teks.
 */
export function cekBarisTanpaJumlah(rows: BarisBarang[]): string | null {
  const salah = rows.filter((r) => r.barang_id && !(Number(r.qty) > 0));
  if (salah.length) return `Isi jumlah (> 0) untuk: ${salah.map((r) => r.label ?? "barang terpilih").join(", ")} — atau hapus barisnya`;
  // Diskon teks tidak valid (NaN) dulu jadi 0 diam-diam lewat `Number(x || 0)`.
  const diskonSalah = rows.filter((r) => r.barang_id && r.diskon_persen !== "" && r.diskon_persen !== undefined && !(Number(r.diskon_persen) >= 0 && Number(r.diskon_persen) <= 100));
  return diskonSalah.length ? `Diskon harus 0–100% untuk: ${diskonSalah.map((r) => r.label ?? "barang terpilih").join(", ")}` : null;
}
