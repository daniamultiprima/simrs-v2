"use client";

/**
 * QR CODE (qrcode, MIT) sebagai SVG — tajam saat dicetak di ukuran berapa pun.
 *
 *   <QrCode value="00012345" size={80} />                         // kartu pasien
 *   <QrCode value={`${location.origin}/verifikasi/${token}`} />    // verifikasi dokumen
 *
 * Koreksi kesalahan level M (tetap terbaca walau ~15% rusak/terlipat).
 */
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";

export function QrCode({ value, size = 96, className }: { value: string; size?: number; className?: string }) {
  const [svg, setSvg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (!value) {
      setSvg(null);
      return;
    }
    import("qrcode")
      .then((QR) => QR.toString(value, { type: "svg", errorCorrectionLevel: "M", margin: 0, color: { dark: "#000000", light: "#ffffff" } }))
      .then((s) => alive && setSvg(s))
      .catch(() => alive && setSvg(null));
    return () => {
      alive = false;
    };
  }, [value]);

  return (
    <span
      role="img"
      aria-label={`Kode QR: ${value}`}
      className={cn("inline-block bg-white [&>svg]:block [&>svg]:size-full", className)}
      style={{ width: size, height: size }}
      // SVG dihasilkan pustaka qrcode dari string kita sendiri (bukan input HTML pengguna) → aman.
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  );
}
