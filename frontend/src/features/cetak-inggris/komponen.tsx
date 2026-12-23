"use client";

/**
 * Komponen bersama dokumen cetak berbahasa Inggris (N3-18).
 */
import type { ReactNode } from "react";
import { QrCode } from "@/components/media/qr-code";
import { useTtd } from "@/components/print/format-dokumen";
import { tanggalEn } from "./api";

/** Judul bagian dokumen (gaya sama dengan cetak Indonesia). */
export function H({ children }: { children: ReactNode }) {
  return <h2 className="mb-1 mt-4 border-b border-black/40 pb-0.5 text-[10.5pt] font-bold uppercase">{children}</h2>;
}

/** Penanda isian teks bebas yang dicatat dokter dalam Bahasa Indonesia. */
export function TandaTeksBebas() {
  return <sup className="ml-0.5 text-[7pt] font-normal">†</sup>;
}

/** Catatan kaki penanda (dagger / asterisk) di akhir dokumen. */
export function CatatanKaki({ teksBebas, icdIndonesia }: { teksBebas: boolean; icdIndonesia: boolean }) {
  if (!teksBebas && !icdIndonesia) return null;
  return (
    <div className="avoid-break mt-4 border-t border-black/30 pt-1 text-[8pt] italic leading-snug">
      {teksBebas && <p>† Free text recorded in Indonesian by the attending clinician; reproduced as written.</p>}
      {icdIndonesia && <p>* English ICD title not yet available in the hospital&apos;s code master; the Indonesian title is shown. The ICD code is authoritative.</p>}
    </div>
  );
}

/**
 * Blok tanda tangan bahasa Inggris — label, kota, tampil nama/NIP/SIP & QR TTE mengikuti
 * Format Dokumen (dicocokkan lewat `role`, sama seperti <Signature> cetak Indonesia).
 */
export function SignatureEn({ role, name, sip, date, city, imageUrl }: { role: string; name?: string | null; sip?: string | null; date?: string | null; city?: string; imageUrl?: string | null }) {
  const t = useTtd(role, city);
  if (!t.tampil) return null;
  return (
    <div className="avoid-break ml-auto mt-8 w-64 text-center text-[10pt] [break-before:avoid]">
      {t.tampilKotaTanggal && (
        <p>
          {t.kota ? `${t.kota}, ` : ""}
          {tanggalEn(date ?? new Date())}
        </p>
      )}
      <p className="font-semibold">{t.label}</p>
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="" className="mx-auto h-16 object-contain" />
      ) : t.qrUrl ? (
        <div className="flex h-16 justify-center">
          <QrCode value={t.qrUrl} size={60} />
        </div>
      ) : (
        <div className="h-16" />
      )}
      <p className="font-bold underline">{(t.tampilNama && name) || "(..............................)"}</p>
      {t.tampilSip && sip && <p>Licence no. (SIP) {sip}</p>}
    </div>
  );
}
