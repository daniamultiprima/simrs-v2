"use client";

/** Peta status & badge modul alat. Status selalu disertai label teks (bukan warna saja). */
import type { Tone } from "@/components/ui/badge";
import { Badge } from "@/components/ui/badge";
import type { Alat } from "./api";

export const STATUS_ALAT: Record<string, { label: string; tone: Tone }> = {
  BAIK: { label: "Baik", tone: "success" },
  RUSAK_RINGAN: { label: "Rusak ringan", tone: "warning" },
  RUSAK_BERAT: { label: "Rusak berat", tone: "danger" },
  DIPERBAIKI: { label: "Sedang diperbaiki", tone: "info" },
  DIHAPUS: { label: "Dihapus", tone: "neutral" },
};

export const STATUS_WO: Record<string, { label: string; tone: Tone }> = {
  DILAPORKAN: { label: "Dilaporkan", tone: "warning" },
  DIKERJAKAN: { label: "Dikerjakan", tone: "info" },
  MENUNGGU_SUKU_CADANG: { label: "Menunggu suku cadang", tone: "accent" },
  SELESAI: { label: "Selesai", tone: "success" },
  TIDAK_BISA_DIPERBAIKI: { label: "Tidak bisa diperbaiki", tone: "danger" },
};

export const PRIORITAS_TONE: Record<string, Tone> = { RENDAH: "neutral", SEDANG: "info", TINGGI: "warning", DARURAT: "danger" };

export function KalibrasiBadge({ k }: { k: Alat["kalibrasi"] }) {
  switch (k.status) {
    case "TIDAK_WAJIB":
      return <span className="text-xs text-subtle">Tidak wajib</span>;
    case "BELUM":
      return <Badge tone="danger" dot>Belum dikalibrasi</Badge>;
    case "TIDAK_LAIK":
      return <Badge tone="danger" dot>Tidak laik pakai</Badge>;
    case "KEDALUWARSA":
      return <Badge tone="danger" dot>Kedaluwarsa {Math.abs(k.sisa_hari ?? 0)} hr</Badge>;
    case "SEGERA":
      return <Badge tone="warning" dot>{k.sisa_hari} hari lagi</Badge>;
    default:
      return <Badge tone="success" dot>Berlaku</Badge>;
  }
}

export function PemeliharaanBadge({ p }: { p: Alat["pemeliharaan"] }) {
  if (p.status === "TIDAK_TERJADWAL") return <span className="text-xs text-subtle">Tidak terjadwal</span>;
  if (p.status === "TERLAMBAT") return <Badge tone="danger" dot>Terlambat{p.sisa_hari != null ? ` ${Math.abs(p.sisa_hari)} hr` : ""}</Badge>;
  if (p.status === "SEGERA") return <Badge tone="warning" dot>{p.sisa_hari} hari lagi</Badge>;
  return <Badge tone="success" dot>Terjadwal</Badge>;
}
