"use client";

/**
 * Kerangka cetak untuk dokumen kecil (tiket 80 mm, kartu pasien, gelang, label)
 * — berbeda dari PrintDocument (A4 dengan kop surat).
 * Ukuran kertas diatur dengan @page sesuai lebar media printer.
 *
 * FORMAT DOKUMEN (Pengaturan → Format Dokumen & Ekspor): bila dokumen terdaftar di registri
 * (dikenali dari rute), ukuran media, margin, font, & ukuran huruf mengikuti konfigurasi RS.
 * Isi yang dirancang untuk ukuran `pageSize` DISKALAKAN agar pas di media baru (mis. struk
 * 80 → 58 mm, stiker 50×25 → 38×25). `pageSize` lain dari rancangan registri (mis. label
 * mode A4 ?ukuran=a4, gelang bayi) dianggap varian dan tetap memakai ukurannya sendiri.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { useFormatDokumen } from "@/lib/format-dokumen";

/** "80mm auto" / "86mm 54mm" / "A4" → [lebar, tinggi|0] mm. */
function ukuran(pageSize: string): [number, number] | null {
  if (/^A4$/i.test(pageSize.trim())) return [210, 297];
  const m = pageSize.match(/^([\d.]+)mm\s+(auto|([\d.]+)mm)$/);
  return m ? [Number(m[1]), m[3] ? Number(m[3]) : 0] : null;
}

export function NarrowPrint({
  title,
  pageSize,
  ready: siap,
  error,
  autoPrint,
  children,
}: {
  title: string;
  /** Nilai CSS @page size rancangan, mis. "80mm auto", "86mm 54mm", "260mm 30mm" */
  pageSize: string;
  ready: boolean;
  error?: string | null;
  autoPrint?: boolean;
  children: ReactNode;
}) {
  const fmt = useFormatDokumen();
  const desain = ukuran(pageSize);
  // Konfigurasi hanya berlaku bila komponen memakai ukuran rancangan registri (bukan varian).
  const cfg = fmt.data && desain && fmt.data.komponen === "NarrowPrint" && desain[0] === fmt.data.desain.lebar_mm && desain[1] === fmt.data.desain.tinggi_mm ? fmt.data : null;
  const ready = siap && !fmt.isLoading;

  useEffect(() => {
    document.title = title;
  }, [title]);

  useEffect(() => {
    if (!ready || !autoPrint) return;
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, [ready, autoPrint]);

  // "80mm auto" BUKAN nilai @page size yang sah (browser mengabaikannya → jatuh ke A4).
  // Untuk struk gulungan, tinggi kertas = tinggi konten yang diukur.
  const isiRef = useRef<HTMLDivElement>(null);
  const [tinggiMm, setTinggiMm] = useState<number | null>(null);
  const gulungan = cfg ? cfg.jenis_kertas === "gulungan" : /\bauto\b/.test(pageSize);
  useEffect(() => {
    const el = isiRef.current;
    if (!gulungan || !ready || !el) return;
    const ukur = () => setTinggiMm(Math.ceil((el.getBoundingClientRect().height * 25.4) / 96) + 2);
    ukur();
    const ro = new ResizeObserver(ukur);
    ro.observe(el);
    return () => ro.disconnect();
  }, [gulungan, ready]);

  let size = gulungan ? pageSize.replace(/\bauto\b/, `${tinggiMm ?? 150}mm`) : pageSize;
  let margin = "0";
  let zoom = 1;
  let lebarIsiMm: number | null = null;
  if (cfg && desain) {
    const m = cfg.margin;
    const tinggiMedia = gulungan ? (tinggiMm ?? 150) + m.atas + m.bawah : cfg.tinggi_mm;
    size = `${cfg.lebar_mm}mm ${tinggiMedia}mm`;
    margin = `${m.atas}mm ${m.kanan}mm ${m.bawah}mm ${m.kiri}mm`;
    // Skala isi: pas lebar (gulungan) atau pas lebar & tinggi (label), dikali ukuran huruf.
    const lebarTersedia = cfg.lebar_mm - m.kiri - m.kanan;
    lebarIsiMm = lebarTersedia;
    const sx = lebarTersedia / desain[0];
    const sy = !gulungan && desain[1] ? (cfg.tinggi_mm - m.atas - m.bawah) / desain[1] : sx;
    zoom = Math.min(sx, sy) * (cfg.ukuran_font / (cfg.ukuran_font_bawaan || 10));
    if (Math.abs(zoom - 1) < 0.005) zoom = 1;
  }

  return (
    <div className="min-h-screen bg-surface-3 py-6 print:min-h-0 print:bg-white print:py-0">
      {/* Ukuran kertas khusus dokumen ini (menimpa @page A4 bawaan). Margin bawaan 0: konten
          sudah seukuran media (kartu 86×54, gelang, label 50×25) — margin membuat konten
          meluber ke halaman/label berikutnya. */}
      <style>{`@media print { @page { size: ${size}; margin: ${margin}; } }`}</style>
      <div className="no-print mx-auto mb-4 flex max-w-md items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-2 shadow-card">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{title}</p>
          {fmt.draf && <p className="truncate text-xs text-muted">PRATINJAU DRAF format (belum disimpan)</p>}
          {!fmt.draf && cfg && cfg.salinan > 1 && <p className="truncate text-xs text-muted">Disarankan dicetak {cfg.salinan} rangkap</p>}
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" icon={<X />} onClick={() => window.close()}>
            Tutup
          </Button>
          <Button size="sm" icon={<Printer />} onClick={() => window.print()} disabled={!ready}>
            Cetak
          </Button>
        </div>
      </div>
      <div className="flex justify-center">
        {error ? (
          <ErrorState message={error} />
        ) : !ready ? (
          <Spinner />
        ) : (
          <div ref={isiRef} className="print-page bg-white text-black shadow-card print:shadow-none" data-format-dokumen={cfg?.kode} style={cfg?.font ? { fontFamily: cfg.font } : undefined}>
            {/* Isi diskalakan & ditengahkan di area cetak media baru (blok biasa → page break label tetap berlaku). */}
            {zoom !== 1 ? (
              <div style={{ width: lebarIsiMm ? `${lebarIsiMm}mm` : undefined }}>
                <div style={{ zoom, width: "fit-content", margin: "0 auto" }}>{children}</div>
              </div>
            ) : (
              children
            )}
          </div>
        )}
      </div>
    </div>
  );
}
