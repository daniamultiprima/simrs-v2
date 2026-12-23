"use client";

/**
 * LEMBAR OBSERVASI PASIEN — grafik suhu (biru, ●) & nadi (merah, ×) + tekanan darah (batang),
 * tabel TTV, kesadaran, SpO₂, nyeri, & skor NEWS2 (EWS) dengan kategori respons klinis.
 * Satu halaman memuat 24 pengukuran; pengukuran berikutnya berlanjut ke halaman baru.
 * Standar: STARKES 2024 (PP — pemantauan & observasi pasien, EWS).
 */
import { useSearchParams } from "next/navigation";
import { errorMessage } from "@/lib/api";
import { angka, jam, jenisKelamin, tanggal } from "@/lib/format";
import { PatientBox, PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { useObservasi, type Ttv, type IdentitasKunjungan } from "./api";
import { TtdKolom } from "./ttd";

const PER_HALAMAN = 24;
const NEWS_WARNA: Record<string, string> = { RENDAH: "#ffffff", RENDAH_SEDANG: "#fde68a", SEDANG: "#fdba74", TINGGI: "#fca5a5" };
const exact = { printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" } as const;

const n = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

function Grafik({ data }: { data: Ttv[] }) {
  const W = 680;
  const H = 230;
  const L = 44;
  const T = 8;
  const cw = (W - L - 4) / PER_HALAMAN;
  // Sumbu: suhu 35–41 °C ≈ nadi 40–160 x/menit (skala kiri ganda seperti lembar observasi manual).
  const yS = (s: number) => T + ((41 - s) / 6) * (H - T - 18);
  const yN = (v: number) => T + ((160 - v) / 120) * (H - T - 18);
  const yTD = (v: number) => T + ((220 - v) / 180) * (H - T - 18) * 0.999;
  const x = (i: number) => L + cw * i + cw / 2;
  const path = (pts: [number, number][]) => pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
  const suhu = data.map((d, i) => [i, n(d.suhu)] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  const nadi = data.map((d, i) => [i, n(d.nadi)] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={exact}>
      {/* grid */}
      {Array.from({ length: 7 }, (_, k) => 35 + k).map((s) => (
        <g key={s}>
          <line x1={L} x2={W - 4} y1={yS(s)} y2={yS(s)} stroke="#999" strokeWidth={s === 37 ? 1 : 0.4} strokeDasharray={s === 37 ? "" : "2 2"} />
          <text x={4} y={yS(s) + 3} fontSize={8} fill="#1d4ed8">{s}°</text>
          <text x={22} y={yS(s) + 3} fontSize={8} fill="#b91c1c">{40 + (s - 35) * 20}</text>
        </g>
      ))}
      {data.map((_, i) => (
        <line key={i} x1={L + cw * i} x2={L + cw * i} y1={T} y2={H - 18} stroke="#ccc" strokeWidth={0.4} />
      ))}
      {/* Tekanan darah: batang sistolik–diastolik */}
      {data.map((d, i) =>
        n(d.sistolik) !== null && n(d.diastolik) !== null ? (
          <g key={`td${i}`}>
            <line x1={x(i)} x2={x(i)} y1={yTD(n(d.sistolik)!)} y2={yTD(n(d.diastolik)!)} stroke="#111" strokeWidth={2.2} opacity={0.35} />
          </g>
        ) : null,
      )}
      <path d={path(nadi.map(([i, v]) => [x(i), yN(Math.max(40, Math.min(160, v)))]))} fill="none" stroke="#b91c1c" strokeWidth={1.2} />
      {nadi.map(([i, v]) => (
        <text key={`n${i}`} x={x(i)} y={yN(Math.max(40, Math.min(160, v))) + 3} fontSize={9} textAnchor="middle" fill="#b91c1c" fontWeight={700}>×</text>
      ))}
      <path d={path(suhu.map(([i, v]) => [x(i), yS(Math.max(35, Math.min(41, v)))]))} fill="none" stroke="#1d4ed8" strokeWidth={1.2} />
      {suhu.map(([i, v]) => (
        <circle key={`s${i}`} cx={x(i)} cy={yS(Math.max(35, Math.min(41, v)))} r={2.4} fill="#1d4ed8" />
      ))}
      {data.map((d, i) => (
        <text key={`t${i}`} x={x(i)} y={H - 6} fontSize={7} textAnchor="middle">{jam(d.waktu)}</text>
      ))}
      <text x={4} y={H - 6} fontSize={7}>Jam</text>
    </svg>
  );
}

function Halaman({ k, data, mulai }: { k: IdentitasKunjungan; data: Ttv[]; mulai: number }) {
  const baris: [string, (d: Ttv) => React.ReactNode][] = [
    // Kolom sempit (24 per halaman): tanggal "03/11" (dulu "03 No" terpotong) & TD bertumpuk
    // sistolik di atas diastolik (dulu "150/92146/89" saling menimpa antarkolom).
    ["Tanggal", (d) => `${d.waktu.slice(8, 10)}/${d.waktu.slice(5, 7)}`],
    [
      "TD (mmHg)",
      (d) =>
        d.sistolik ? (
          <>
            {d.sistolik}
            <br />
            {d.diastolik ?? "-"}
          </>
        ) : (
          ""
        ),
    ],
    ["Nadi", (d) => d.nadi ?? ""],
    ["RR", (d) => d.respirasi ?? ""],
    ["Suhu", (d) => (n(d.suhu) === null ? "" : angka(d.suhu, 1))],
    ["SpO₂ %", (d) => (d.spo2 ? `${d.spo2}${d.oksigen_tambahan ? "*" : ""}` : "")],
    ["Kesadaran", (d) => (d.kesadaran ? d.kesadaran.slice(0, 1) : "")],
    ["GCS", (d) => (d.gcs_e ? `${d.gcs_e}${d.gcs_v}${d.gcs_m}` : "")],
    ["Nyeri", (d) => d.skala_nyeri ?? ""],
    ["NEWS2", (d) => (d.news2 ? d.news2.skor : "")],
    ["Paraf", (d) => (d.petugas_nama ?? "").split(" ").map((w) => w[0]).join("").slice(0, 3)],
  ];
  return (
    <div className={mulai > 0 ? "break-before-page" : ""}>
      {mulai > 0 && <p className="mb-2 text-[9pt] font-semibold">Lanjutan — {k.pasien_nama} · RM {k.no_rm} (pengukuran ke-{mulai + 1} dst.)</p>}
      <Grafik data={data} />
      <table className="mt-1 w-full table-fixed border-collapse text-[7pt]" style={exact}>
        <tbody>
          {baris.map(([label, f]) => (
            <tr key={label}>
              <td className="w-[56px] border border-black/40 px-0.5 font-semibold leading-tight">{label}</td>
              {Array.from({ length: PER_HALAMAN }, (_, i) => {
                const d = data[i];
                const bg = label === "NEWS2" && d?.news2?.risiko ? NEWS_WARNA[d.news2.risiko] : undefined;
                return (
                  <td key={i} className="overflow-hidden whitespace-nowrap border border-black/40 text-center leading-tight" style={{ background: bg }}>
                    {d ? f(d) : ""}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CetakObservasi({ id }: { id: number }) {
  const sp = useSearchParams();
  const q = { dari: sp.get("dari") ?? undefined, sampai: sp.get("sampai") ?? undefined };
  const { data, isLoading, error } = useObservasi(id, q);
  const settings = useAllSettings();
  const k = data?.kunjungan;
  const halaman: Ttv[][] = [];
  for (let i = 0; i < (data?.ttv.length ?? 0); i += PER_HALAMAN) halaman.push(data!.ttv.slice(i, i + PER_HALAMAN));

  return (
    <PrintDocument title="LEMBAR OBSERVASI PASIEN" subtitle="Grafik tanda vital & Early Warning Score (NEWS2)" nomor={k?.no_registrasi} loading={isLoading} error={error ? errorMessage(error) : null}>
      {k && data && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", k.pasien_nama],
              ["No. RM", k.no_rm],
              ["Tgl. lahir / umur", `${tanggal(k.tanggal_lahir)} / ${k.umur.teks}`],
              ["Jenis kelamin", jenisKelamin(k.jenis_kelamin)],
              ["Ruang / kelas", `${k.unit_nama}${k.kelas_nama ? ` / ${k.kelas_nama}` : ""}`],
              ["DPJP", k.dokter_nama],
              ["Alergi", k.alergi || "Tidak ada"],
              ["Diagnosis / keluhan", k.keluhan_utama],
            ]}
          />
          {halaman.length === 0 ? (
            <p className="italic">Belum ada pengukuran tanda vital pada periode ini.</p>
          ) : (
            halaman.map((h, i) => <Halaman key={i} k={k} data={h} mulai={i * PER_HALAMAN} />)
          )}
          <div className="mt-2 grid grid-cols-2 gap-4 text-[7.5pt]">
            <p>
              Legenda: <span className="text-[#1d4ed8]">● suhu (°C, skala biru)</span> · <span className="text-[#b91c1c]">× nadi (x/menit, skala merah)</span> · batang abu-abu = tekanan darah
              (sistolik–diastolik) · SpO₂* = dengan oksigen · Kesadaran A/V/P/U/C.
            </p>
            <p>
              NEWS2: <span className="px-1" style={{ background: NEWS_WARNA.RENDAH_SEDANG, ...exact }}>skor 3 pada satu parameter</span> → evaluasi segera;{" "}
              <span className="px-1" style={{ background: NEWS_WARNA.SEDANG, ...exact }}>5–6</span> → respons cepat dokter;{" "}
              <span className="px-1" style={{ background: NEWS_WARNA.TINGGI, ...exact }}>≥ 7</span> → respons darurat (tim reaksi cepat). Sesuaikan dengan SPO EWS RS.
            </p>
          </div>
          <div className="mt-4 grid grid-cols-2">
            <div />
            <TtdKolom role="Perawat Penanggung Jawab" date={null} city={settings.data?.dokumen.kota_ttd} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
