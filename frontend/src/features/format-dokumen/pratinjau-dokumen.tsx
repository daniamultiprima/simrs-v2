"use client";

/**
 * PRATINJAU LANGSUNG Format Dokumen dengan data contoh. Memakai komponen cetak yang sama
 * (Letterhead, Signature, TtdKolom, Bagian, Watermark) dengan konfigurasi DRAF disuntikkan
 * lewat FormatDokumenContext — yang terlihat di sini = yang tercetak.
 */
import { useEffect, useRef, useState } from "react";
import type { AllSettings } from "@/lib/types";
import { FormatDokumenContext, isiPlaceholder, type FormatDokumen } from "@/lib/format-dokumen";
import { Letterhead, PatientBox, Signature, TtdTambahan } from "@/components/print/print-layout";
import { Bagian, Watermark } from "@/components/print/format-dokumen";
import { TtdKolom } from "@/features/dokumen/ttd";
import { QrCode } from "@/components/media/qr-code";
import type { DefDokumen } from "./api";

const PX_PER_MM = 96 / 25.4;

export function PratinjauDokumen({ cfg, def, settings }: { cfg: FormatDokumen; def: DefDokumen; settings: AllSettings }) {
  const wadah = useRef<HTMLDivElement>(null);
  const [lebarWadah, setLebarWadah] = useState(480);
  useEffect(() => {
    const el = wadah.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLebarWadah(el.clientWidth));
    ro.observe(el);
    setLebarWadah(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const lebarPx = Math.max(cfg.lebar_mm, 20) * PX_PER_MM;
  const zoom = Math.min(1.6, (lebarWadah - 16) / lebarPx);
  const m = cfg.margin;
  const tinggi = cfg.tinggi_mm || (cfg.jenis_kertas === "gulungan" ? 0 : 0);
  const rs = settings.rumah_sakit;
  const judul = cfg.judul || def.judul || def.nama.toUpperCase();
  const ph = (t: string) => isiPlaceholder(t, { rs: { ...rs }, judul, nomor: "CONTOH/001/XI/2026", petugas: "Petugas Contoh" });
  const font = cfg.font || (def.komponen === "NarrowPrint" ? "inherit" : settings.dokumen.font_dokumen);
  const skala = cfg.ukuran_font / (cfg.ukuran_font_bawaan || 10.5);
  const kota = cfg.ttd.kota || settings.dokumen.kota_ttd;

  return (
    <FormatDokumenContext.Provider value={cfg}>
      <div ref={wadah} className="overflow-hidden rounded-lg bg-surface-3 p-2">
        <div style={{ zoom }} className="mx-auto w-fit">
          {def.komponen === "Layar" ? (
            <Kertas cfg={cfg} font={font}>
              <p className="text-center text-[13pt] font-bold uppercase">Laporan (halaman aplikasi)</p>
              <p className="mt-2 text-center text-[9pt] text-black/60">Hanya kertas, orientasi, & margin yang diterapkan pada halaman ini.</p>
              <ContohTabel />
            </Kertas>
          ) : def.komponen === "NarrowPrint" ? (
            <Kertas cfg={cfg} font={font} tinggiMin={cfg.jenis_kertas === "gulungan" ? 60 : undefined}>
              <div style={{ zoom: skala }} className="text-[8pt] leading-tight">
                <p className="font-extrabold uppercase">{rs.nama_singkat || rs.nama}</p>
                <p className="font-bold">{def.nama}</p>
                <p>RM 00-12-34 · Budi Santoso · L · 12/05/1980</p>
                {def.bagian.map((b) => (
                  <Bagian key={b.kode} kode={b.kode}>
                    <p className="text-black/60">[{b.label}]</p>
                  </Bagian>
                ))}
              </div>
              {cfg.label && <p className="mt-1 text-[7pt] text-black/50">× {cfg.label.jumlah} label</p>}
            </Kertas>
          ) : (
            <Kertas cfg={cfg} font={font}>
              {cfg.watermark && <Watermark teks={ph(cfg.watermark)} />}
              {cfg.tampilkan_kop && <Letterhead settings={settings} logo={cfg.tampilkan_logo} logoKanan={cfg.tampilkan_logo_kanan} />}
              {cfg.tampilkan_judul && (
                <div className="mb-4 text-center">
                  <h1 className="text-[13pt] font-extrabold uppercase tracking-wide underline">{judul}</h1>
                  <p className="text-[10pt]">Nomor: CONTOH/001/XI/2026</p>
                </div>
              )}
              {cfg.baris_header.length > 0 && (
                <div className="mb-3 text-center text-[9.5pt] leading-snug">
                  {cfg.baris_header.map((b, i) => (
                    <p key={i}>{ph(b)}</p>
                  ))}
                </div>
              )}
              <div className="relative text-[10.5pt] leading-normal" style={skala !== 1 ? { zoom: skala } : undefined}>
                <PatientBox rows={[["Nama pasien", "Budi Santoso"], ["No. RM", "00-12-34"], ["Tgl. lahir", "12 Mei 1980"], ["Penjamin", "BPJS Kesehatan"]]} />
                <p>Isi dokumen contoh. Teks ini menunjukkan font, ukuran huruf, dan margin yang dipakai saat dokumen dicetak.</p>
                {def.bagian.map((b) => (
                  <Bagian key={b.kode} kode={b.kode}>
                    <p className="mt-3 border-b border-black/30 font-bold uppercase">{b.label}</p>
                    <p className="text-[9.5pt] text-black/70">Contoh isi bagian &quot;{b.label}&quot;.</p>
                  </Bagian>
                ))}
                {def.ttd.length === 1 && <Signature role={def.ttd[0]} name="dr. Contoh Nama, Sp.PD" nip="198001012010011001" sip="SIP/123/2026" city={settings.dokumen.kota_ttd} />}
                {def.ttd.length > 1 && (
                  <div className="mt-8 grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(def.ttd.length, 3)}, minmax(0, 1fr))` }}>
                    {def.ttd.map((r) => (
                      <TtdKolom key={r} role={r} name="Nama Contoh" date={null} city={settings.dokumen.kota_ttd} />
                    ))}
                  </div>
                )}
              </div>
              <TtdTambahan cfg={cfg} kota={kota} />
              {cfg.tampilkan_qr && (
                <div className="mt-6 flex items-center gap-3 text-[8pt] text-black/70">
                  <QrCode value="https://contoh.rs/v/CONTOH" size={56} />
                  <p>Pindai QR untuk memeriksa keaslian dokumen ini (bila dokumen mendukung verifikasi)</p>
                </div>
              )}
              {((cfg.tampilkan_footer && cfg.teks_footer) || cfg.baris_footer.length > 0) && (
                <footer className="mt-8 border-t border-black/30 pt-2 text-center text-[8pt]">
                  {cfg.tampilkan_footer && cfg.teks_footer && <p>{ph(cfg.teks_footer)}</p>}
                  {cfg.baris_footer.map((b, i) => (
                    <p key={i}>{ph(b)}</p>
                  ))}
                </footer>
              )}
              {cfg.nomor_halaman && cfg.jenis_kertas === "lembar" && <p className="absolute bottom-[3mm] right-[6mm] text-[8pt] text-black/60">Halaman 1 dari 1</p>}
            </Kertas>
          )}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">
        {cfg.lebar_mm} × {tinggi ? `${tinggi} mm` : "panjang isi (gulungan)"} · margin {m.atas}/{m.kanan}/{m.bawah}/{m.kiri} mm{cfg.salinan > 1 ? ` · ${cfg.salinan} rangkap` : ""}
      </p>
    </FormatDokumenContext.Provider>
  );
}

function Kertas({ cfg, font, children, tinggiMin }: { cfg: FormatDokumen; font: string; children: React.ReactNode; tinggiMin?: number }) {
  const m = cfg.margin;
  return (
    <article
      className="relative overflow-hidden bg-white text-black shadow-card"
      style={{
        width: `${cfg.lebar_mm}mm`,
        height: cfg.tinggi_mm ? `${cfg.tinggi_mm}mm` : undefined,
        minHeight: tinggiMin ? `${tinggiMin}mm` : undefined,
        padding: `${m.atas}mm ${m.kanan}mm ${m.bawah}mm ${m.kiri}mm`,
        fontFamily: font,
        backgroundImage: "linear-gradient(#fff,#fff), linear-gradient(rgba(14,124,134,.18),rgba(14,124,134,.18))",
        backgroundClip: "content-box, padding-box",
      }}
    >
      {children}
    </article>
  );
}

function ContohTabel() {
  return (
    <table className="mt-4 w-full border-collapse text-[9pt]">
      <thead>
        <tr className="bg-black/5">
          {["No", "Uraian", "Jumlah"].map((h) => (
            <th key={h} className="border border-black/40 px-1 text-left">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {[1, 2, 3].map((i) => (
          <tr key={i}>
            <td className="border border-black/30 px-1">{i}</td>
            <td className="border border-black/30 px-1">Baris contoh {i}</td>
            <td className="border border-black/30 px-1 text-right">{(i * 1250).toLocaleString("id-ID")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
