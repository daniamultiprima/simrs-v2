"use client";

/**
 * LAYOUT DOKUMEN CETAK — pengganti seluruh file PHP print di v1.
 *
 * Dua lapis konfigurasi tanpa menyentuh kode:
 *  1. Pengaturan → Identitas & Dokumen RS → Dokumen (GLOBAL): kop, logo, warna, font,
 *     footer, ukuran kertas, kota tanda tangan, QR verifikasi.
 *  2. Pengaturan → Format Dokumen & Ekspor (PER DOKUMEN, menang atas global): kertas
 *     (A4/F4/Letter/A5/thermal/label/kustom), orientasi, margin, font & ukuran, kop/logo/QR/
 *     footer, nomor halaman, watermark, judul kustom, baris kepala/kaki ber-placeholder,
 *     blok tanda tangan, bagian opsional, saran rangkap. Dokumen dikenali dari rute
 *     (/cetak/<kode>/...) lewat registri backend config/dokumen/*.js — atau prop `kode`.
 *
 *   <PrintDocument title="RESUME MEDIS" nomor="RJ-20261103-0001" loading={isLoading}>
 *     ...isi dokumen...
 *     <Bagian kode="penunjang">...</Bagian>          (components/print/format-dokumen)
 *     <Signature role="Dokter Penanggung Jawab" name="dr. Andi" />
 *   </PrintDocument>
 *
 * Halaman cetak ada di src/app/cetak/... (tanpa sidebar). Tombol "Cetak" memanggil
 * window.print(); di dialog cetak browser pilih "Simpan sebagai PDF" untuk file PDF.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Hospital, Printer, X } from "lucide-react";
import { api } from "@/lib/api";
import { tanggal } from "@/lib/format";
import type { AllSettings } from "@/lib/types";
import { cssHalaman, isiPlaceholder, useFormatDokumen, type FormatDokumen } from "@/lib/format-dokumen";
import { ME_KEY } from "@/hooks/use-auth";
import type { CurrentUser } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Spinner, ErrorState } from "@/components/ui/feedback";
import { QrCode } from "@/components/media/qr-code";
import { QrDokumenContext, Watermark, useTtd } from "./format-dokumen";

/** Ukuran kertas lama (dokumen yang belum terdaftar di registri Format Dokumen). */
const KERTAS = {
  A4: { w: "210mm", h: "297mm", page: "A4" },
  F4: { w: "215mm", h: "330mm", page: "215mm 330mm" },
  Letter: { w: "216mm", h: "279mm", page: "letter" },
} as const;

export function useAllSettings() {
  return useQuery({ queryKey: ["pengaturan", "all"], queryFn: () => api.get<AllSettings>("/pengaturan"), staleTime: 5 * 60_000 });
}

/** Kop surat dinamis. `logo`/`logoKanan` (Format Dokumen) menimpa pengaturan global. */
export function Letterhead({ settings, logo, logoKanan = true }: { settings: AllSettings; logo?: boolean; logoKanan?: boolean }) {
  const { rumah_sakit: rs, branding, dokumen } = settings;
  const kontak = [rs.telepon && `Telp. ${rs.telepon}`, rs.email, rs.website].filter(Boolean).join(" · ");
  const tampilLogo = logo ?? dokumen.tampilkan_logo;
  return (
    <header className="mb-5 flex items-center gap-4 border-b-[3px] pb-3" style={{ borderColor: dokumen.warna_kop }}>
      {tampilLogo &&
        (branding.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={branding.logo_url} alt="" className="h-16 w-16 object-contain" />
        ) : (
          <div className="grid h-16 w-16 place-items-center rounded-lg text-white" style={{ background: dokumen.warna_kop }}>
            <Hospital className="size-8" />
          </div>
        ))}
      <div className="flex-1 text-center leading-tight">
        {dokumen.baris_kop_1 && <p className="text-[11pt] font-semibold uppercase">{dokumen.baris_kop_1}</p>}
        {dokumen.baris_kop_2 && <p className="text-[11pt] font-semibold uppercase">{dokumen.baris_kop_2}</p>}
        <p className="text-[15pt] font-extrabold uppercase" style={{ color: dokumen.warna_kop }}>
          {rs.nama}
        </p>
        <p className="text-[9pt]">{[rs.alamat, rs.kota, rs.kode_pos].filter(Boolean).join(", ")}</p>
        {kontak && <p className="text-[9pt]">{kontak}</p>}
      </div>
      {logoKanan && dokumen.logo_kanan_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={dokumen.logo_kanan_url} alt="" className="h-16 w-16 object-contain" />
      ) : (
        tampilLogo && <div className="w-16" />
      )}
    </header>
  );
}

/**
 * Blok tanda tangan: "Kota, tanggal" + jabatan + ruang ttd + nama.
 * Label, kota, baris tanggal, nama/NIP/SIP, & TTE QR mengikuti Format Dokumen (dicocokkan lewat `role`).
 */
export function Signature({ role, name, nip, sip, date, city, imageUrl }: { role: string; name?: string | null; nip?: string | null; sip?: string | null; date?: string | null; city?: string; imageUrl?: string | null }) {
  const t = useTtd(role, city);
  if (!t.tampil) return null;
  return (
    // break-before:avoid → browser memindahkan beberapa baris terakhir isi bersama tanda tangan,
    // bukan mencetak tanda tangan sendirian (yatim) di halaman baru.
    <div className="avoid-break ml-auto mt-8 w-64 text-center text-[10pt] [break-before:avoid]">
      {t.tampilKotaTanggal && (
        <p>
          {t.kota ? `${t.kota}, ` : ""}
          {tanggal(date ?? new Date())}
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
      {t.tampilNip && nip && <p>NIP. {nip}</p>}
      {t.tampilSip && sip && <p>SIP. {sip}</p>}
    </div>
  );
}

/** Blok tanda tangan TAMBAHAN dari Format Dokumen (mis. "Mengetahui, Kepala Ruangan"). */
export function TtdTambahan({ cfg, kota }: { cfg: FormatDokumen; kota: string }) {
  const daftar = cfg.ttd.tambahan.filter((t) => t.label);
  if (!daftar.length) return null;
  return (
    <div className="avoid-break mt-8 grid gap-4 text-center text-[10pt]" style={{ gridTemplateColumns: `repeat(${Math.min(daftar.length, 3)}, minmax(0, 1fr))` }}>
      {daftar.map((t, i) => (
        <div key={i}>
          <p className="min-h-[1.2em]">{cfg.ttd.tampil_kota_tanggal && i === daftar.length - 1 ? `${kota ? `${kota}, ` : ""}${tanggal(new Date())}` : ""}</p>
          <p className="font-semibold">{t.label}</p>
          <div className="h-16" />
          <p className="font-bold underline">{t.nama || "(..............................)"}</p>
        </div>
      ))}
    </div>
  );
}

/** Tabel identitas pasien standar di dokumen medis. */
export function PatientBox({ rows }: { rows: [string, ReactNode][] }) {
  const half = Math.ceil(rows.length / 2);
  const col = (items: [string, ReactNode][]) => (
    <table className="w-full text-[10pt]">
      <tbody>
        {items.map(([k, v]) => (
          <tr key={k} className="align-top">
            <td className="w-32 py-0.5 pr-1">{k}</td>
            <td className="w-3 py-0.5">:</td>
            <td className="py-0.5 font-semibold">{v || "-"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  // items-start: tanpa ini tabel kolom yang lebih pendek meregang setinggi kolom lain → baris
  // identitas berjarak renggang tidak beraturan bila ada nilai panjang (nama/alamat/diagnosis).
  return (
    <div className="avoid-break mb-4 grid grid-cols-2 items-start gap-6 rounded border border-black/40 px-3 py-2">
      {col(rows.slice(0, half))}
      {col(rows.slice(half))}
    </div>
  );
}

export function PrintDocument({
  title,
  subtitle,
  nomor,
  loading,
  error,
  children,
  autoPrint = false,
  width = "210mm",
  verifikasi,
  kode,
}: {
  title: string;
  subtitle?: ReactNode;
  nomor?: ReactNode;
  loading?: boolean;
  error?: string | null;
  children?: ReactNode;
  autoPrint?: boolean;
  /** Lebar kertas lama: "210mm" (A4), "80mm" (struk/etiket), dst. Diabaikan bila dokumen terdaftar di Format Dokumen. */
  width?: string;
  /**
   * Opsional: tampilkan QR verifikasi keaslian di kaki dokumen (jika
   * Pengaturan → Dokumen → "Tampilkan QR" aktif). `jenis` lihat backend
   * modules/verifikasi (RESUME_MEDIS, HASIL_LAB, SURAT, KWITANSI, ...).
   * `ringkasan` hanya dipakai untuk jenis generik (mis. PERSETUJUAN).
   */
  verifikasi?: { jenis: string; refId: number; ringkasan?: Record<string, string> };
  /** Kode registri Format Dokumen (bawaan: dikenali dari rute halaman). */
  kode?: string;
}) {
  const { data: settings, isLoading } = useAllSettings();
  const fmt = useFormatDokumen(kode);
  const cfg = fmt.data;
  const me = useQuery({ queryKey: ME_KEY, queryFn: () => api.get<CurrentUser>("/auth/me"), staleTime: 5 * 60_000, retry: false, enabled: Boolean(cfg && (cfg.baris_header.length || cfg.baris_footer.length)) });
  const tampilQr = cfg ? cfg.tampilkan_qr : Boolean(settings?.dokumen.tampilkan_qr);
  const showQr = Boolean(verifikasi && tampilQr) || Boolean(verifikasi && cfg?.ttd.tte_qr);
  const qr = useQuery({
    queryKey: ["verifikasi", verifikasi?.jenis, verifikasi?.refId],
    queryFn: () => api.post<{ token: string; url: string }>("/verifikasi", { jenis: verifikasi!.jenis, ref_id: verifikasi!.refId, ringkasan: verifikasi!.ringkasan }),
    enabled: showQr && !fmt.isLoading,
    staleTime: Infinity,
    retry: false,
  });

  // ---- Kertas -------------------------------------------------------------
  // Terdaftar di Format Dokumen → kertas/margin dari konfigurasi efektif. Belum terdaftar →
  // perilaku lama: "210mm" mengikuti ukuran kertas global, lebar lain = dokumen sempit.
  const lembarPenuh = width === "210mm";
  const kertasLama = KERTAS[settings?.dokumen.ukuran_kertas ?? "A4"] ?? KERTAS.A4;
  const iso = !cfg ? (width === "148mm" ? "A5" : width === "105mm" ? "105mm 148mm" : null) : null;
  const label = cfg ? cfg.jenis_kertas !== "lembar" : !lembarPenuh && !iso;
  const lebar = cfg ? `${cfg.lebar_mm}mm` : lembarPenuh ? kertasLama.w : width;
  const isiRef = useRef<HTMLDivElement>(null);
  const [tinggiLabelMm, setTinggiLabelMm] = useState<number | null>(null);
  // Tunggu QR & format siap (atau gagal) sebelum cetak otomatis, agar ukuran kertas & QR benar.
  const ready = !loading && !isLoading && !fmt.isLoading && Boolean(settings) && !error && (!showQr || !qr.isLoading);
  const ukurLabel = label && !(cfg?.jenis_kertas === "label" && cfg.tinggi_mm > 0);

  useEffect(() => {
    if (ready && autoPrint) {
      const t = setTimeout(() => window.print(), 400);
      return () => clearTimeout(t);
    }
  }, [ready, autoPrint]);

  const margin = cfg?.margin ?? { atas: 3, kanan: 3, bawah: 3, kiri: 3 };
  useEffect(() => {
    const el = isiRef.current;
    if (!ukurLabel || !ready || !el) return;
    const ukur = () => {
      const anak = Array.from(el.children).filter((c) => getComputedStyle(c).display !== "none");
      // Tinggi label + margin vertikalnya (margin label terakhir ikut dihitung browser →
      // tanpa ini muncul halaman kosong di akhir).
      const tinggi = (c: Element) => {
        const cs = getComputedStyle(c);
        return c.getBoundingClientRect().height + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
      };
      const px = anak.length ? Math.max(...anak.map(tinggi)) : el.getBoundingClientRect().height;
      // + margin @page atas & bawah + 2mm cadangan pembulatan
      setTinggiLabelMm(Math.ceil((px * 25.4) / 96) + margin.atas + margin.bawah + 2);
    };
    ukur();
    const ro = new ResizeObserver(ukur);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ukurLabel, ready, margin.atas, margin.bawah]);

  const judul = (cfg?.judul || title) ?? "";
  useEffect(() => {
    if (judul) document.title = `${judul}${typeof nomor === "string" ? ` - ${nomor}` : ""}`;
  }, [judul, nomor]);

  const font = cfg?.font || settings?.dokumen.font_dokumen || "Arial";
  const skala = cfg ? cfg.ukuran_font / (cfg.ukuran_font_bawaan || 10.5) : 1;
  const qrUrl = qr.data && typeof window !== "undefined" ? `${window.location.origin}${qr.data.url}` : null;
  const rs = settings?.rumah_sakit;
  const ph = (t: string) => isiPlaceholder(t, { rs: rs ? { ...rs } : undefined, judul, nomor: typeof nomor === "string" ? nomor : "", petugas: me.data?.nama });
  const footer = cfg ? (cfg.tampilkan_footer ? cfg.teks_footer : "") : settings?.dokumen.teks_footer;
  const padding = cfg ? `${margin.atas}mm ${margin.kanan}mm ${margin.bawah}mm ${margin.kiri}mm` : label ? "3mm" : iso ? "8mm" : "14mm";
  const gayaArtikel: CSSProperties = { width: lebar, padding, minHeight: cfg ? (cfg.jenis_kertas === "lembar" ? `${cfg.tinggi_mm}mm` : undefined) : lembarPenuh ? kertasLama.h : undefined, fontFamily: font };
  const kotaTtd = cfg?.ttd.kota || settings?.dokumen.kota_ttd || "";

  return (
    <div className="min-h-screen bg-surface-3 py-6 print:bg-white print:py-0">
      {cfg ? (
        <style>{cssHalaman(cfg, label ? tinggiLabelMm : null, cfg.nomor_halaman && cfg.jenis_kertas === "lembar", font)}</style>
      ) : (
        <>
          {lembarPenuh && kertasLama.page !== "A4" && <style>{`@media print { @page { size: ${kertasLama.page}; } }`}</style>}
          {iso && <style>{`@media print { @page { size: ${iso}; margin: 8mm; } }`}</style>}
          {label && <style>{`@media print { @page { size: ${width} ${tinggiLabelMm ?? 100}mm; margin: 3mm; } }`}</style>}
        </>
      )}
      <div className="no-print sticky top-0 z-10 mx-auto mb-4 flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-2 shadow-card" style={{ maxWidth: lebar, minWidth: "min(26rem, 100%)" }}>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{judul}</p>
          {(fmt.draf || (cfg && cfg.salinan > 1)) && (
            <p className="truncate text-xs text-muted">
              {fmt.draf ? "PRATINJAU DRAF format (belum disimpan)" : `Disarankan dicetak ${cfg!.salinan} rangkap`}
            </p>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="ghost" size="sm" icon={<X />} onClick={() => window.close()}>
            Tutup
          </Button>
          <Button size="sm" icon={<Printer />} onClick={() => window.print()} disabled={!ready}>
            Cetak / PDF
          </Button>
        </div>
      </div>

      <article
        className="print-page relative mx-auto bg-white text-black shadow-card"
        // Padding layar = margin @page saat cetak, agar pratinjau sama dengan hasil cetak.
        style={gayaArtikel}
        data-format-dokumen={cfg?.kode}
      >
        {error ? (
          <ErrorState message={error} />
        ) : !ready || !settings ? (
          <Spinner />
        ) : (
          <QrDokumenContext.Provider value={qrUrl}>
            {cfg?.watermark && <Watermark teks={ph(cfg.watermark)} />}
            {(cfg ? cfg.tampilkan_kop : lembarPenuh) && <Letterhead settings={settings} logo={cfg?.tampilkan_logo} logoKanan={cfg?.tampilkan_logo_kanan ?? true} />}
            {(cfg ? cfg.tampilkan_judul : true) && (
              <div className={label ? "mb-4 text-center print:hidden" : "mb-4 text-center"}>
                <h1 className="text-[13pt] font-extrabold uppercase tracking-wide underline">{judul}</h1>
                {nomor && <p className="text-[10pt]">Nomor: {nomor}</p>}
                {subtitle && <div className="text-[10pt]">{subtitle}</div>}
              </div>
            )}
            {cfg && cfg.baris_header.length > 0 && (
              <div className="mb-3 text-center text-[9.5pt] leading-snug">
                {cfg.baris_header.map((b, i) => (
                  <p key={i}>{ph(b)}</p>
                ))}
              </div>
            )}
            <div ref={isiRef} className="relative text-[10.5pt] leading-normal" style={skala !== 1 ? { zoom: skala } : undefined}>
              {children}
            </div>
            {cfg && <TtdTambahan cfg={cfg} kota={kotaTtd} />}
            {showQr && tampilQr && qr.data && (
              <div className="avoid-break mt-6 flex items-center gap-3 text-[8pt] text-black/70">
                <QrCode value={`${window.location.origin}${qr.data.url}`} size={64} />
                <p>
                  Pindai QR untuk memeriksa keaslian dokumen ini
                  <br />
                  <span className="font-mono">{window.location.host}{qr.data.url}</span>
                </p>
              </div>
            )}
            {(footer || (cfg && cfg.baris_footer.length > 0)) && (
              <footer className={`${label ? "print:hidden " : ""}mt-8 border-t border-black/30 pt-2 text-center text-[8pt]`}>
                {footer && <p>{ph(footer)}</p>}
                {cfg?.baris_footer.map((b, i) => (
                  <p key={i}>{ph(b)}</p>
                ))}
              </footer>
            )}
          </QrDokumenContext.Provider>
        )}
      </article>
    </div>
  );
}
