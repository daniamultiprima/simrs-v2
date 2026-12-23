"use client";

/**
 * TEKS PAS-LEBAR — satu baris teks yang otomatis mengecil agar muat di
 * wadahnya (nama poli/dokter panjang, nomor antrean di panel kecil). Bila
 * pada skala minimum masih tidak muat, sisanya dipotong dengan elipsis.
 *
 * Ukuran huruf ditentukan kelas/gaya pemanggil (mis. "tv-2xl"); komponen ini
 * hanya mengalikan dengan faktor 0..1 (em) sehingga tetap mengikuti --u.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export function TeksPas({ children, className = "", style, min = 0.55, judul }: { children: ReactNode; className?: string; style?: CSSProperties; min?: number; judul?: string }) {
  const luar = useRef<HTMLSpanElement>(null);
  const dalam = useRef<HTMLSpanElement>(null);
  const [skala, setSkala] = useState(1);
  const skalaRef = useRef(1);

  useLayoutEffect(() => {
    const o = luar.current;
    const i = dalam.current;
    if (!o || !i || typeof ResizeObserver === "undefined") return;
    const ukur = () => {
      const s = skalaRef.current;
      const alami = i.scrollWidth / s; // lebar teks pada skala 1
      const tersedia = o.clientWidth;
      if (!alami || !tersedia) return;
      const baru = Math.max(min, Math.min(1, Math.floor((tersedia / alami) * 0.985 * 100) / 100));
      if (Math.abs(baru - s) >= 0.01) {
        skalaRef.current = baru;
        setSkala(baru);
      }
    };
    // ResizeObserver memanggil callback saat mulai mengamati → ukuran awal terukur.
    const ro = new ResizeObserver(ukur);
    ro.observe(o);
    ro.observe(i);
    return () => ro.disconnect();
  }, [min, children]);

  return (
    <span ref={luar} className={`block w-full min-w-0 overflow-hidden ${className}`} style={{ whiteSpace: "nowrap", ...style }} title={judul}>
      <span
        ref={dalam}
        style={{ display: "inline-block", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", verticalAlign: "middle", fontSize: `${skala}em`, lineHeight: "inherit" }}
      >
        {children}
      </span>
    </span>
  );
}
