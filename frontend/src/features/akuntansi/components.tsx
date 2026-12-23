"use client";

/**
 * Komponen bersama modul akuntansi: filter periode, pilih akun, angka rupiah,
 * tabel laporan bertingkat, badge status jurnal, tombol ekspor & cetak.
 */
import type { ReactNode } from "react";
import { Printer } from "lucide-react";
import { cn } from "@/lib/cn";
import { rupiah, toInputDate } from "@/lib/format";
import { Combobox } from "@/components/ui/combobox";
import { Input, Select } from "@/components/ui/input";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type ExcelSheet } from "@/lib/export-excel";
import { ExportMenu } from "@/components/shared/export-menu";
import { useRekening, type StatusJurnal } from "./api";

// ---------------------------------------------------------------------------
// Angka
// ---------------------------------------------------------------------------

/**
 * Isian nominal teks → rupiah (2 desimal). Mendukung "1.250.000,50", "1.500" (titik = pemisah
 * ribuan, BUKAN 1,5), "1250000.5", "Rp 1.000". Kosong → 0; tidak valid → NaN.
 */
export function parseRupiah(s: string | number | null | undefined): number {
  if (typeof s === "number") return s;
  const t = String(s ?? "").trim().replace(/^rp\.?\s*/i, "").replace(/\s/g, "");
  if (!t) return 0;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

const rupiahSenFmt = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Rupiah untuk AKUNTANSI: buku besar menyimpan sen (DECIMAL 2 digit). rupiah() membulatkan ke
 * rupiah utuh → jurnal Rp 1.500.000,50 tampil "Rp 1.500.001" & selisih sen tak terlihat.
 * Nilai bulat tetap tanpa desimal; nilai bersen tampil ",50".
 */
export function rupiahAkt(v: number | string | null | undefined): string {
  const n = Math.round(Number(v ?? 0) * 100) / 100;
  if (!Number.isFinite(n)) return rupiah(0);
  return Number.isInteger(n) ? rupiah(n) : rupiahSenFmt.format(n);
}

/** Rupiah rata kanan; negatif ditampilkan dalam kurung (konvensi laporan keuangan). */
export function Rp({ v, bold, muted, className }: { v: number | null | undefined; bold?: boolean; muted?: boolean; className?: string }) {
  const n = Number(v ?? 0);
  const text = n < 0 ? `(${rupiahAkt(-n)})` : rupiahAkt(n);
  return <span className={cn("tabular whitespace-nowrap", bold && "font-bold", muted && "text-muted", n < 0 && "text-danger", className)}>{n === 0 && muted ? "–" : text}</span>;
}

// ---------------------------------------------------------------------------
// Periode
// ---------------------------------------------------------------------------
const pad = (n: number) => String(n).padStart(2, "0");
export function presetPeriode(kind: string): { dari: string; sampai: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const last = (yy: number, mm: number) => toInputDate(new Date(yy, mm + 1, 0));
  switch (kind) {
    case "bulan-lalu":
      return { dari: `${m === 0 ? y - 1 : y}-${pad(m === 0 ? 12 : m)}-01`, sampai: last(m === 0 ? y - 1 : y, m === 0 ? 11 : m - 1) };
    case "kuartal": {
      const q = Math.floor(m / 3) * 3;
      return { dari: `${y}-${pad(q + 1)}-01`, sampai: last(y, q + 2) };
    }
    case "tahun":
      return { dari: `${y}-01-01`, sampai: `${y}-12-31` };
    case "tahun-lalu":
      return { dari: `${y - 1}-01-01`, sampai: `${y - 1}-12-31` };
    default:
      return { dari: `${y}-${pad(m + 1)}-01`, sampai: last(y, m) };
  }
}

/** Filter rentang tanggal dengan preset cepat. */
export function PeriodeFilter({ dari, sampai, onChange, className }: { dari: string; sampai: string; onChange: (v: { dari: string; sampai: string }) => void; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <Select
        className="w-40"
        value=""
        onChange={(e) => e.target.value && onChange(presetPeriode(e.target.value))}
        options={[
          { value: "", label: "Periode cepat…" },
          { value: "bulan", label: "Bulan ini" },
          { value: "bulan-lalu", label: "Bulan lalu" },
          { value: "kuartal", label: "Kuartal ini" },
          { value: "tahun", label: "Tahun ini" },
          { value: "tahun-lalu", label: "Tahun lalu" },
        ]}
      />
      <Input type="date" value={dari} max={sampai} onChange={(e) => onChange({ dari: e.target.value, sampai })} className="w-40" aria-label="Dari tanggal" />
      <span className="text-sm text-muted">s.d.</span>
      <Input type="date" value={sampai} min={dari} onChange={(e) => onChange({ dari, sampai: e.target.value })} className="w-40" aria-label="Sampai tanggal" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pilih akun / rekening
// ---------------------------------------------------------------------------
export function AkunCombobox({ value, onChange, tipe, kas, initialLabel, invalid, placeholder = "Cari kode / nama akun", disabled }: { value: number | null | undefined; onChange: (id: number | null) => void; tipe?: string; kas?: boolean; initialLabel?: string; invalid?: boolean; placeholder?: string; disabled?: boolean }) {
  return (
    <Combobox<number>
      endpoint="/akuntansi/akun/options"
      params={{ tipe, kas: kas ? "true" : undefined }}
      value={value ?? null}
      onChange={(v) => onChange(v)}
      initialLabel={initialLabel}
      placeholder={placeholder}
      invalid={invalid}
      disabled={disabled}
    />
  );
}

export function RekeningSelect({ value, onChange, className, invalid }: { value: number | "" | null | undefined; onChange: (id: number | null) => void; className?: string; invalid?: boolean }) {
  const { data } = useRekening();
  return (
    <Select
      className={className}
      invalid={invalid}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      placeholder="— Pilih rekening kas/bank —"
      options={(data ?? []).filter((r) => r.aktif).map((r) => ({ value: r.id, label: `${r.nama}${r.no_rekening ? ` · ${r.no_rekening}` : ""}` }))}
    />
  );
}

// ---------------------------------------------------------------------------
// Status jurnal
// ---------------------------------------------------------------------------
const STATUS: Record<StatusJurnal, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draf", tone: "neutral" },
  DIAJUKAN: { label: "Menunggu persetujuan", tone: "warning" },
  POSTED: { label: "Diposting", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  DIBATALKAN: { label: "Dibalik", tone: "info" },
};
export function StatusJurnalBadge({ status }: { status: StatusJurnal }) {
  const s = STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return (
    <Badge tone={s.tone} dot>
      {s.label}
    </Badge>
  );
}

export const LABEL_SUMBER: Record<string, string> = {
  MANUAL: "Manual",
  TAGIHAN_FINAL: "Pendapatan tagihan",
  PEMBAYARAN: "Pembayaran kasir",
  PEMBALIK: "Pembalik",
  HPP_RESEP: "HPP obat",
  PENERIMAAN_FARMASI: "Penerimaan farmasi",
  PENERIMAAN_LOGISTIK: "Penerimaan logistik",
  KLAIM: "Klaim JKN",
  GAJI: "Penggajian",
  CKPN: "CKPN",
  PENYUSUTAN: "Penyusutan",
  ASET_PEROLEHAN: "Perolehan aset",
  ASET_PELEPASAN: "Pelepasan aset",
  PENERIMAAN_PIUTANG: "Penerimaan piutang",
  BAYAR_HUTANG: "Bayar utang",
  HUTANG_MANUAL: "Utang",
  JASPEL_MITRA: "Jasa dokter mitra",
  JASPEL_MITRA_BAYAR: "Bayar jasa dokter mitra",
  PENGGANTIAN_OBAT: "Penggantian obat JKN",
  EMETERAI: "Bea meterai",
  KAS_MASUK: "Kas masuk",
  KAS_KELUAR: "Kas keluar",
  KAS_TRANSFER: "Transfer",
  TUTUP_TAHUN: "Penutup tahun",
  IMPOR_ACCURATE: "Impor Accurate",
  JURNAL_BERULANG: "Jurnal berulang",
  BALIK_OTOMATIS: "Balik otomatis",
  PENGHAPUSAN_PIUTANG: "Penghapusan piutang",
  UANG_MUKA_PEMASOK: "Uang muka pemasok",
  PAKAI_UANG_MUKA: "Pakai uang muka",
  KEMBALI_UANG_MUKA: "Kembali uang muka",
  OPNAME_KAS_KECIL: "Opname kas kecil",
  PENERIMAAN_KLAIM: "Penerimaan klaim BPJS",
  SELISIH_FAKTUR: "Selisih faktur pemasok",
};

// ---------------------------------------------------------------------------
// Tabel laporan bertingkat
// ---------------------------------------------------------------------------
export type StatementRow = { kode?: string; nama: string; depth?: number; is_header?: boolean; nilai: number; banding?: number | null; subtotal?: boolean; utama?: boolean };

export function StatementTable({ rows, kolomBanding, labelKini = "Nilai", labelBanding = "Pembanding", className }: { rows: StatementRow[]; kolomBanding?: boolean; labelKini?: string; labelBanding?: string; className?: string }) {
  return (
    <div className={cn("scrollbar-thin overflow-x-auto", className)}>
      <table className="w-full min-w-[520px] text-sm">
        <thead>
          <tr className="border-b border-border text-xs font-semibold uppercase tracking-wide text-muted">
            <th className="py-2 text-left">Uraian</th>
            <th className="w-44 py-2 text-right">{labelKini}</th>
            {kolomBanding && <th className="w-44 py-2 text-right">{labelBanding}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={`${r.kode ?? r.nama}-${i}`}
              className={cn("border-b border-border/60", r.subtotal && "bg-surface-2/60", r.utama && "bg-primary-soft")}
            >
              <td className={cn("py-1.5 pr-3", (r.is_header || r.subtotal) && "font-semibold", r.utama && "font-extrabold")} style={{ paddingLeft: `${(r.depth ?? 0) * 16}px` }}>
                {r.kode && <span className="tabular mr-2 text-xs text-subtle">{r.kode}</span>}
                {r.nama}
              </td>
              <td className="py-1.5 text-right">
                <Rp v={r.nilai} bold={r.is_header || r.subtotal} />
              </td>
              {kolomBanding && (
                <td className="py-1.5 text-right">
                  <Rp v={r.banding ?? 0} bold={r.is_header || r.subtotal} muted />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Tombol ekspor Excel & cetak. `print` membuka halaman cetak di tab baru. */
export function ExportPrint({ filename, sheets, printHref, disabled }: { filename: string; sheets: () => ExcelSheet[]; printHref?: string; disabled?: boolean }) {
  return (
    <div className="flex gap-2">
      <ExportMenu filename={filename} sheets={sheets} disabled={disabled} label="Ekspor" />
      {printHref && (
        <Button variant="outline" size="sm" icon={<Printer />} disabled={disabled} onClick={() => window.open(printHref, "_blank", "noopener")}>
          Cetak
        </Button>
      )}
    </div>
  );
}

/** Indikator seimbang/tidak (debit = kredit, aset = L+E, dll.). */
export function BalanceIndicator({ ok, labelOk = "Seimbang", labelBad = "Tidak seimbang", detail }: { ok: boolean; labelOk?: string; labelBad?: string; detail?: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold", ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger")}>
      <span aria-hidden>{ok ? "✓" : "!"}</span>
      {ok ? labelOk : labelBad}
      {detail && <span className="font-normal">{detail}</span>}
    </span>
  );
}
