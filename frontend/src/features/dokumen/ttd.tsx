"use client";

/**
 * Blok tanda tangan ringkas untuk beberapa penanda tangan berdampingan
 * (mis. tim operasi, petugas & pasien). Untuk satu penanda tangan di kanan
 * gunakan <Signature> dari print-layout. Label/kota/tampilan mengikuti Format Dokumen.
 */
import { tanggal } from "@/lib/format";
import { useTtd } from "@/components/print/format-dokumen";
import { QrCode } from "@/components/media/qr-code";

export function TtdKolom({ role, name, sip, nip, date, city }: { role: string; name?: string | null; sip?: string | null; nip?: string | null; date?: string | null; city?: string | null }) {
  const t = useTtd(role, city);
  if (!t.tampil) return null;
  return (
    <div className="avoid-break px-2 text-center text-[9pt]">
      {/* min-h = tinggi satu baris (leading-normal) → kolom tanpa tanggal tetap sejajar dengan kolom bertanggal. */}
      <p className="min-h-[1.5em]">{date !== undefined && t.tampilKotaTanggal ? `${t.kota ? `${t.kota}, ` : ""}${tanggal(date ?? new Date())}` : ""}</p>
      <p className="font-semibold">{t.label}</p>
      {t.qrUrl ? (
        <div className="flex h-14 justify-center">
          <QrCode value={t.qrUrl} size={52} />
        </div>
      ) : (
        <div className="h-14" />
      )}
      <p className="font-bold underline">{(t.tampilNama && name) || "(..............................)"}</p>
      {t.tampilNip && nip && <p>NIP. {nip}</p>}
      {t.tampilSip && sip && <p>SIP. {sip}</p>}
    </div>
  );
}
