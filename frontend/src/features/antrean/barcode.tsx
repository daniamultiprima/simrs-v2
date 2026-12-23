/**
 * BARCODE CODE 128-B sebagai SVG — tanpa library tambahan.
 * Dipakai untuk kartu pasien, gelang, label rekam medis, tiket antrean.
 *
 *   <Barcode value="00012345" height={40} />
 *
 * Code 128-B mendukung karakter ASCII 32–127 (angka, huruf, tanda baca).
 * Struktur: [Start B] [data...] [checksum] [Stop]
 */

// Pola lebar garis/spasi untuk nilai 0–105 (bergantian: garis, spasi, ...) + Stop.
const PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232",
];
const STOP = "2331112";
const START_B = 104;

/** Ubah teks menjadi daftar lebar modul (garis/spasi bergantian, diawali garis). */
export function code128bWidths(text: string): number[] {
  const values: number[] = [];
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code > 127) throw new Error(`Karakter tidak didukung Code128-B: ${ch}`);
    values.push(code - 32);
  }
  // Checksum: (nilai start + Σ nilai × posisi) mod 103
  const checksum = values.reduce((sum, v, i) => sum + v * (i + 1), START_B) % 103;
  const seq = [PATTERNS[START_B], ...values.map((v) => PATTERNS[v]), PATTERNS[checksum], STOP];
  return seq.flatMap((p) => p.split("").map(Number));
}

export function Barcode({
  value,
  height = 40,
  moduleWidth = 1.6,
  showText = true,
  className,
}: {
  value: string;
  height?: number;
  /** Lebar 1 modul (px). Makin besar makin mudah dipindai. */
  moduleWidth?: number;
  showText?: boolean;
  className?: string;
}) {
  let widths: number[];
  try {
    widths = code128bWidths(value);
  } catch {
    return <span className="text-xs text-danger">Barcode tidak valid</span>;
  }
  const quiet = 10; // margin putih wajib di kiri-kanan (quiet zone)
  const total = widths.reduce((a, b) => a + b, 0) + quiet * 2;
  const textH = showText ? 12 : 0;

  const bars: { x: number; w: number }[] = [];
  let x = quiet;
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars.push({ x, w }); // indeks genap = garis hitam
    x += w;
  });

  return (
    <svg
      className={className}
      width={total * moduleWidth}
      height={height + textH}
      viewBox={`0 0 ${total} ${height + textH}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`Barcode ${value}`}
    >
      <rect width={total} height={height + textH} fill="#fff" />
      {bars.map((b, i) => (
        <rect key={i} x={b.x} y={0} width={b.w} height={height} fill="#000" />
      ))}
      {showText && (
        <text x={total / 2} y={height + 10} textAnchor="middle" fontSize={10} fontFamily="monospace" fill="#000">
          {value}
        </text>
      )}
    </svg>
  );
}
