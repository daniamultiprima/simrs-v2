"use client";

/**
 * PEMBANTU FORMAT DOKUMEN untuk komponen cetak (lihat lib/format-dokumen.ts).
 *
 *   <Bagian kode="terbilang">...</Bagian>     bagian opsional — disembunyikan bila Super Admin
 *                                             mematikannya (kode harus terdaftar di registri backend
 *                                             config/dokumen/*.js → `bagian`)
 *   const n = useLabelJumlah(6)                jumlah label bawaan dari Format Dokumen
 *   <GayaKertas kode="laporan" />              @page (kertas/orientasi/margin) untuk halaman aplikasi
 *                                             yang dicetak langsung (laporan, RL, rekap kasir)
 *   useTtd(role, city)                         label/kota/tampilan blok tanda tangan (Signature, TtdKolom)
 */
import { createContext, useContext, type ReactNode } from "react";
import { cssHalaman, useFormatDokumen } from "@/lib/format-dokumen";

/** URL verifikasi dokumen (QR keaslian) — dipakai tanda tangan "TTE QR". */
export const QrDokumenContext = createContext<string | null>(null);

export function useBagian(kode: string): boolean {
  const { data } = useFormatDokumen();
  return data?.bagian?.[kode] !== false;
}

export function Bagian({ kode, children }: { kode: string; children: ReactNode }) {
  return useBagian(kode) ? <>{children}</> : null;
}

/** Jumlah label per cetak: parameter URL (bila ada) > Format Dokumen > bawaan komponen. */
export function useLabelJumlah(bawaan: number): number {
  const { data } = useFormatDokumen();
  return data?.label?.jumlah ?? bawaan;
}

export function GayaKertas({ kode }: { kode: string }) {
  const { data } = useFormatDokumen(kode);
  if (!data) return null;
  return <style>{cssHalaman(data)}</style>;
}

/** Aturan tanda tangan efektif untuk satu peran. */
export function useTtd(role: string, city?: string | null) {
  const { data } = useFormatDokumen();
  const qr = useContext(QrDokumenContext);
  const t = data?.ttd;
  const blok = t?.blok.find((b) => b.asal === role);
  return {
    tampil: blok?.tampil !== false,
    label: blok?.label || role,
    kota: t?.kota || city || "",
    tampilKotaTanggal: t?.tampil_kota_tanggal ?? true,
    tampilNama: t?.tampil_nama ?? true,
    tampilNip: t?.tampil_nip ?? true,
    tampilSip: t?.tampil_sip ?? true,
    qrUrl: t?.tte_qr ? qr : null,
  };
}

/** Teks watermark miring (mis. "SALINAN") — berulang di setiap halaman cetak (position: fixed). */
export function Watermark({ teks }: { teks: string }) {
  if (!teks) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-0 grid place-items-center overflow-hidden print:fixed" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
      <span className="-rotate-[30deg] select-none whitespace-nowrap text-[64pt] font-black uppercase tracking-widest text-black/[0.07]">{teks}</span>
    </div>
  );
}

/** Versi fungsi dari useBagian untuk kondisi JSX: `const bagian = useBagianFn(); {bagian("terbilang") && ...}` */
export function useBagianFn(): (kode: string) => boolean {
  const { data } = useFormatDokumen();
  return (kode: string) => data?.bagian?.[kode] !== false;
}
