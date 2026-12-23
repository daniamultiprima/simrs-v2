"use client";

/**
 * Komponen kecil bersama halaman farmasi klinis & panel resep:
 *  - NamaObat     : nama tampilan tall-man lettering (bila ada) — STARKES SKP 3
 *  - ObatBadges   : penanda generik/bermerek/paten, LASA / high-alert / AWaRe
 *  - useRuangRawat: opsi ruangan rawat (worklist PTO & UDD)
 *  - SafetyAlerts : daftar peringatan CDSS + formularium + LASA + PPRA dengan label jenis berbahasa Indonesia
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { CdssAlerts } from "@/features/cdss/cdss-alerts";
import type { Peringatan } from "@/features/cdss/api";
import { angka } from "@/lib/format";
import { AWARE, JENIS_RUANG_RAWAT, type Aware, type PeringatanResep, type Restriksi } from "./api";
import { kategoriGenerik } from "@/features/farmasi/jenis-barang";

type AtributObat = { nama?: string | null; nama_tallman?: string | null; lasa?: number | boolean | null; high_alert?: number | boolean | null; is_high_alert?: number | boolean | null; aware?: Aware | null; kategori_generik?: string | null };

/**
 * Nama obat dengan tall-man lettering bila sudah ditetapkan (huruf kapital pembeda tetap terbaca).
 * Bila `nama` diawali nama tall-man (mis. nama eMAR "Metformin 500 mg"), sisa nama (kekuatan) dipertahankan.
 */
export function NamaObat({ o, className }: { o: AtributObat; className?: string }) {
  const t = o.nama_tallman;
  const nama = o.nama ?? "";
  const teks = !t ? nama : nama.toLowerCase().startsWith(t.toLowerCase()) ? `${t}${nama.slice(t.length)}` : t;
  return <span className={cn(t && "tracking-wide", className)}>{teks}</span>;
}

/** Penanda obat: kategori generik/bermerek/paten, high-alert, LASA, kategori AWaRe. */
export function ObatBadges({ o, className }: { o: AtributObat; className?: string }) {
  const ha = Boolean(Number(o.high_alert ?? o.is_high_alert ?? 0));
  const lasa = Boolean(Number(o.lasa ?? 0));
  const kat = kategoriGenerik(o.kategori_generik);
  if (!ha && !lasa && !o.aware && !kat) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {kat && <Badge tone={kat.tone}>{kat.label}</Badge>}
      {ha && <Badge tone="danger">High-alert</Badge>}
      {lasa && <Badge tone="warning">LASA</Badge>}
      {o.aware && <Badge tone={AWARE[o.aware].tone}>AWaRe {AWARE[o.aware].label}</Badge>}
    </span>
  );
}

export function AwareBadge({ aware }: { aware: Aware | null | undefined }) {
  if (!aware) return <span className="text-subtle">—</span>;
  return <Badge tone={AWARE[aware].tone}>{AWARE[aware].label}</Badge>;
}

export const useRuangRawat = () =>
  useQuery({ queryKey: ["unit", "ruang-rawat"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options", { jenis: JENIS_RUANG_RAWAT }), staleTime: 10 * 60_000 });

const LABEL_JENIS: Record<string, string> = { FORMULARIUM: "Formularium RS", LASA: "LASA (nama/rupa mirip)", PPRA: "PPRA antibiotik" };

/**
 * Peringatan keamanan resep. CdssAlerts hanya mengenal jenis CDSS (alergi/interaksi/duplikasi/dosis); jenis
 * keselamatan obat diberi label yang terbaca, dan peringatan formularium yang menahan resep ditandai.
 */
export function SafetyAlerts({ items, className, compact }: { items: PeringatanResep[]; className?: string; compact?: boolean }) {
  const tampil = items.map((p) => ({
    ...p,
    jenis: (LABEL_JENIS[p.jenis] ?? p.jenis) as Peringatan["jenis"],
    pesan: p.blokir ? `${p.pesan} — perlu alasan klinis untuk melanjutkan` : p.pesan,
  })) as Peringatan[];
  return <CdssAlerts items={tampil} className={className} compact={compact} />;
}

/** Ringkasan aturan restriksi formularium (tabel, drawer, cetak). */
export function ringkasRestriksi(r: Restriksi) {
  const out: string[] = [];
  if (r.hanya_layanan?.length) out.push(`Layanan ${r.hanya_layanan.join("/")}`);
  if (r.restriksi_spesialis?.length) out.push(`Dokter ${r.restriksi_spesialis.join(" / ")}`);
  if (r.restriksi_icd?.length) out.push(`ICD-10 ${r.restriksi_icd.join(", ")}`);
  if (r.restriksi_indikasi) out.push(`Indikasi: ${r.restriksi_indikasi}`);
  if (r.maks_qty_resep != null) out.push(`Maks ${angka(r.maks_qty_resep, 2)}/resep`);
  if (r.maks_hari != null) out.push(`Maks ${r.maks_hari} hari`);
  return out;
}
