"use client";

/**
 * BAGAN ODONTOGRAM (SVG) — notasi FDI, 4 baris: gigi tetap atas, sulung atas,
 * sulung bawah, gigi tetap bawah. Tiap gigi = kotak 5 wilayah (tengah = oklusal/
 * insisal; sisi luar bagan = fasial; sisi dalam = palatal/lingual; ke arah garis
 * tengah = mesial). Klik wilayah → pilih gigi & permukaan.
 *
 * Dipakai juga untuk cetak (readOnly) — kode kondisi tertulis sebagai teks agar
 * tetap terbaca pada cetakan hitam-putih.
 */
import { BARIS, KONDISI, regionKePermukaan, type GigiData, type Permukaan, type Region } from "./kode";

const S = 34; // sisi kotak gigi
const G = 6; // jarak antar-gigi
const MID = 14; // celah garis tengah
const LABEL = 26; // ruang nomor + kode
const ROW_GAP = 14;

export type Pilihan = { gigi: number; permukaan: Permukaan | null } | null;

function xGigi(idx: number, n: number) {
  // Baris 10 gigi (sulung) diletakkan di tengah: geser 3 gigi.
  const offset = n === 10 ? 3 * (S + G) : 0;
  const half = n / 2;
  return offset + idx * (S + G) + (idx >= half ? MID : 0);
}

const LEBAR = 16 * (S + G) + MID;
const TINGGI_BARIS = S + LABEL;

function poly(points: [number, number][]) {
  return points.map((p) => p.join(",")).join(" ");
}

function Gigi({ gigi, x, y, atas, data, pilih, onPilih, readOnly }: { gigi: number; x: number; y: number; atas: boolean; data?: GigiData; pilih: Pilihan; onPilih?: (p: Pilihan) => void; readOnly?: boolean }) {
  const a = S * 0.3;
  const b = S * 0.7;
  const kotakY = atas ? y + LABEL : y;
  const reg: { r: Region; pts: [number, number][] }[] = [
    { r: "atas", pts: [[0, 0], [S, 0], [b, a], [a, a]] },
    { r: "kanan", pts: [[S, 0], [S, S], [b, b], [b, a]] },
    { r: "bawah", pts: [[S, S], [0, S], [a, b], [b, b]] },
    { r: "kiri", pts: [[0, S], [0, 0], [a, a], [a, b]] },
    { r: "tengah", pts: [[a, a], [b, a], [b, b], [a, b]] },
  ];
  const kondisi = data?.kondisi ?? null;
  const dipilih = pilih?.gigi === gigi;
  const hilang = kondisi === "mis" || kondisi === "une";
  const mahkota = kondisi && ["fmc", "poc", "mpc", "gmc", "meb", "pob", "abu"].includes(kondisi);
  const nomorY = atas ? y + 10 : kotakY + S + 22;
  const kodeY = atas ? y + 21 : kotakY + S + 11;
  return (
    <g>
      <text x={x + S / 2} y={nomorY} textAnchor="middle" fontSize={10} fontWeight={700} fill="currentColor">
        {gigi}
      </text>
      {kondisi && (
        <text x={x + S / 2} y={kodeY} textAnchor="middle" fontSize={9} fontWeight={700} fill="#b91c1c">
          {kondisi}
        </text>
      )}
      <g transform={`translate(${x},${kotakY})`}>
        {reg.map(({ r, pts }) => {
          const perm = regionKePermukaan(gigi, r);
          const kode = data?.permukaan?.[perm];
          const fill = kode ? (KONDISI[kode]?.warna ?? "#9ca3af") : "#ffffff";
          const aktif = dipilih && pilih?.permukaan === perm;
          return (
            <polygon
              key={r}
              points={poly(pts)}
              fill={fill}
              fillOpacity={kode ? 0.85 : 1}
              stroke={aktif ? "#f59e0b" : "#475569"}
              strokeWidth={aktif ? 2 : 0.8}
              className={readOnly ? undefined : "cursor-pointer hover:opacity-70"}
              onClick={readOnly ? undefined : () => onPilih?.({ gigi, permukaan: hilang ? null : perm })}
            >
              <title>{`Gigi ${gigi} — ${perm}${kode ? `: ${kode} (${KONDISI[kode]?.label ?? ""})` : ""}`}</title>
            </polygon>
          );
        })}
        {(mahkota || dipilih) && <rect x={-2} y={-2} width={S + 4} height={S + 4} fill="none" stroke={dipilih ? "#f59e0b" : "#7c3aed"} strokeWidth={2} rx={3} pointerEvents="none" />}
        {hilang && (
          <g stroke="#111827" strokeWidth={2} pointerEvents="none">
            <line x1={2} y1={2} x2={S - 2} y2={S - 2} />
            <line x1={S - 2} y1={2} x2={2} y2={S - 2} />
          </g>
        )}
        {kondisi === "rrx" && (
          <text x={S / 2} y={S / 2 + 5} textAnchor="middle" fontSize={16} fontWeight={800} fill="#111827" pointerEvents="none">
            √
          </text>
        )}
      </g>
    </g>
  );
}

export function OdontogramChart({ data, pilih = null, onPilih, readOnly = false, className }: { data: GigiData[]; pilih?: Pilihan; onPilih?: (p: Pilihan) => void; readOnly?: boolean; className?: string }) {
  const map = new Map(data.map((d) => [d.gigi, d]));
  const tinggi = 4 * TINGGI_BARIS + 3 * ROW_GAP + ROW_GAP; // + jarak ekstra antar-rahang
  return (
    <svg viewBox={`-4 -4 ${LEBAR + 8} ${tinggi + 8}`} className={className} role="img" aria-label="Bagan odontogram">
      {BARIS.map((row, ri) => {
        const atas = ri < 2;
        const y = ri * (TINGGI_BARIS + ROW_GAP) + (ri >= 2 ? ROW_GAP : 0);
        return row.map((g, i) => <Gigi key={g} gigi={g} x={xGigi(i, row.length)} y={y} atas={atas} data={map.get(g)} pilih={pilih} onPilih={onPilih} readOnly={readOnly} />);
      })}
      {/* Garis tengah vertikal & garis oklusal */}
      <line x1={LEBAR / 2} y1={0} x2={LEBAR / 2} y2={tinggi} stroke="#94a3b8" strokeDasharray="3 3" />
      <line x1={0} y1={2 * (TINGGI_BARIS + ROW_GAP)} x2={LEBAR} y2={2 * (TINGGI_BARIS + ROW_GAP)} stroke="#94a3b8" strokeDasharray="3 3" />
    </svg>
  );
}

/** Legenda warna kode permukaan. */
export function LegendaOdonto() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {Object.entries(KONDISI)
        .filter(([, k]) => k.warna)
        .map(([kode, k]) => (
          <span key={kode} className="inline-flex items-center gap-1.5">
            <span className="inline-block size-3 rounded-sm border border-black/20" style={{ background: k.warna }} />
            <b>{kode}</b> {k.label}
          </span>
        ))}
      <span className="inline-flex items-center gap-1.5">
        <b>✕</b> hilang / belum erupsi
      </span>
      <span className="inline-flex items-center gap-1.5">
        <b>√</b> sisa akar
      </span>
    </div>
  );
}
