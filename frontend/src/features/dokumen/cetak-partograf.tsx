"use client";

/**
 * PARTOGRAF — format WHO yang dipakai Asuhan Persalinan Normal (APN) Kemenkes:
 *   DJJ · air ketuban & molase · pembukaan serviks (X) & penurunan kepala (O) dengan
 *   GARIS WASPADA (mulai pembukaan 4 cm, 1 cm/jam) & GARIS BERTINDAK (4 jam di kanannya) ·
 *   kontraksi per 10 menit (titik < 20 dtk, arsir 20–40 dtk, hitam > 40 dtk) · oksitosin ·
 *   nadi (●) & tekanan darah (batang) · suhu.
 * Data = isian formulir "Catatan Kebidanan & Partograf Ringkas" berurutan waktu.
 * Catatan: WHO Labour Care Guide (2020) memakai fase aktif mulai 5 cm tanpa garis waspada;
 * lembar ini mengikuti partograf APN yang masih dipakai di Indonesia.
 */
import { errorMessage } from "@/lib/api";
import { angka, jam, tanggal, tanggalJam, tanggalSingkat } from "@/lib/format";
import { PatientBox, PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { usePartograf, type ObservasiPartograf } from "./api";
import { TtdKolom } from "./ttd";

const JAM = 16; // lebar partograf: 16 jam
const KOLOM = JAM * 2; // per 30 menit
const exact = { printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" } as const;

const W = 680;
// Lebar kolom label kiri: judul panel (dibungkus ≤ 3 baris) + angka skala. Dulu 52 → judul
// panjang ("Pembukaan (cm) X · Penurunan O", "Ketuban / Molase") menimpa angka skala & grafik.
const L = 70;
const CW = (W - L - 6) / KOLOM;

const toDate = (s: string) => new Date(s.replace(" ", "T"));

/** Bungkus teks per kata menjadi baris ≤ `maks` karakter (judul panel di kolom kiri yang sempit). */
function bungkus(teks: string, maks: number) {
  const out: string[] = [];
  for (const kata of teks.split(" ")) {
    const akhir = out.length - 1;
    if (akhir >= 0 && `${out[akhir]} ${kata}`.length <= maks) out[akhir] = `${out[akhir]} ${kata}`;
    else out.push(kata);
  }
  return out;
}

function Panel({ judul, tinggi, children }: { judul: string; tinggi: number; children: React.ReactNode }) {
  return (
    <svg viewBox={`0 0 ${W} ${tinggi}`} className="w-full" style={exact} aria-label={judul}>
      {Array.from({ length: KOLOM + 1 }, (_, i) => (
        <line key={i} x1={L + i * CW} x2={L + i * CW} y1={0} y2={tinggi} stroke={i % 2 === 0 ? "#888" : "#ccc"} strokeWidth={i % 2 === 0 ? 0.6 : 0.3} />
      ))}
      <rect x={L} y={0} width={W - L - 6} height={tinggi} fill="none" stroke="#333" strokeWidth={0.8} />
      <text x={2} y={8} fontSize={6.2} fontWeight={700}>
        {bungkus(judul, 11).map((baris, i) => (
          <tspan key={i} x={2} dy={i ? 7 : 0}>
            {baris}
          </tspan>
        ))}
      </text>
      {children}
    </svg>
  );
}

/** Kolom (0..31) dari waktu observasi relatif terhadap mulai. */
function kolomDari(mulai: Date, w: string) {
  return Math.max(0, Math.min(KOLOM - 1, Math.round((toDate(w).getTime() - mulai.getTime()) / 1_800_000)));
}

export function CetakPartograf({ id }: { id: number }) {
  const { data, isLoading, error } = usePartograf(id);
  const settings = useAllSettings();
  const k = data?.kunjungan;
  const obs = data?.observasi ?? [];
  const mulai = obs.length ? toDate(obs[0].waktu) : new Date();
  const cx = (o: ObservasiPartograf) => L + kolomDari(mulai, o.waktu) * CW + CW / 2;

  // Garis waspada mulai saat pembukaan pertama ≥ 4 cm.
  const aktif = obs.find((o) => (o.pembukaan ?? 0) >= 4);
  const bukaY = (cm: number) => 8 + ((10 - cm) / 10) * 180;
  const waspada = aktif ? { x1: cx(aktif), y1: bukaY(aktif.pembukaan!), x2: cx(aktif) + (10 - aktif.pembukaan!) * 2 * CW, y2: bukaY(10) } : null;
  const penurunanAngka = (p?: string) => (p ? Number(p.split("/")[0]) : null);

  const djjY = (v: number) => 6 + ((200 - v) / 120) * 110;
  const nadiY = (v: number) => 6 + ((180 - v) / 120) * 130;

  return (
    <PrintDocument title="PARTOGRAF" subtitle="Pemantauan persalinan kala I aktif (APN / WHO)" nomor={k?.no_registrasi} loading={isLoading} error={error ? errorMessage(error) : null}>
      {k && data && (
        <>
          <PatientBox
            rows={[
              ["Nama ibu", k.pasien_nama],
              ["No. RM", k.no_rm],
              ["Umur", k.umur.teks],
              ["G / P / A", `G${data.obstetri.gravida ?? "-"} P${data.obstetri.para ?? "-"} A${data.obstetri.abortus ?? "-"}`],
              ["HPHT / HPL", `${tanggal(data.obstetri.hpht)} / ${tanggal(data.obstetri.hpl)}`],
              ["Usia kehamilan", data.obstetri.usia_kehamilan ? `${data.obstetri.usia_kehamilan} minggu` : "-"],
              ["Mulai observasi", obs.length ? tanggalJam(obs[0].waktu) : "-"],
              ["Ruang / DPJP", `${k.unit_nama} / ${k.dokter_nama ?? "-"}`],
            ]}
          />
          {obs.length === 0 ? (
            <p className="italic">Belum ada isian &quot;Catatan Kebidanan &amp; Partograf Ringkas&quot; untuk kunjungan ini.</p>
          ) : (
            <div className="space-y-1 text-[7pt]">
              {/* DJJ */}
              <Panel judul="DJJ" tinggi={122}>
                {[80, 100, 120, 140, 160, 180, 200].map((v) => (
                  <g key={v}>
                    <line x1={L} x2={W - 6} y1={djjY(v)} y2={djjY(v)} stroke={v === 120 || v === 160 ? "#16a34a" : "#ddd"} strokeWidth={v === 120 || v === 160 ? 0.8 : 0.4} />
                    <text x={L - 18} y={djjY(v) + 2.5} fontSize={6.5}>{v}</text>
                  </g>
                ))}
                <path
                  d={obs.filter((o) => o.djj).map((o, i) => `${i ? "L" : "M"}${cx(o).toFixed(1)},${djjY(Math.max(80, Math.min(200, o.djj!))).toFixed(1)}`).join(" ")}
                  fill="none"
                  stroke="#111"
                  strokeWidth={0.9}
                />
                {obs.filter((o) => o.djj).map((o) => <circle key={o.id} cx={cx(o)} cy={djjY(Math.max(80, Math.min(200, o.djj!)))} r={2} fill="#111" />)}
              </Panel>

              {/* Ketuban & molase */}
              <Panel judul="Ketuban / Molase" tinggi={26}>
                <line x1={L} x2={W - 6} y1={13} y2={13} stroke="#bbb" strokeWidth={0.4} />
                {obs.map((o) => (
                  <g key={o.id}>
                    {o.ketuban && <text x={cx(o)} y={10} fontSize={7} textAnchor="middle" fontWeight={700}>{o.ketuban.slice(0, 1)}</text>}
                    {o.molase && <text x={cx(o)} y={23} fontSize={7} textAnchor="middle">{o.molase}</text>}
                  </g>
                ))}
              </Panel>

              {/* Pembukaan & penurunan */}
              <Panel judul="Pembukaan (cm) X · Penurunan O" tinggi={196}>
                {Array.from({ length: 11 }, (_, cm) => (
                  <g key={cm}>
                    <line x1={L} x2={W - 6} y1={bukaY(cm)} y2={bukaY(cm)} stroke={cm === 4 ? "#999" : "#ddd"} strokeWidth={0.4} />
                    <text x={L - 12} y={bukaY(cm) + 2.5} fontSize={6.5}>{cm}</text>
                    {cm <= 5 && <text x={L - 26} y={bukaY(cm) + 2.5} fontSize={6} fill="#555">{cm}/5</text>}
                  </g>
                ))}
                {waspada && (
                  <>
                    <line {...waspada} stroke="#ca8a04" strokeWidth={1.4} />
                    <text x={waspada.x2 - 30} y={waspada.y2 + 10} fontSize={7} fill="#ca8a04" fontWeight={700}>WASPADA</text>
                    <line x1={waspada.x1 + 8 * CW} y1={waspada.y1} x2={waspada.x2 + 8 * CW} y2={waspada.y2} stroke="#dc2626" strokeWidth={1.4} />
                    <text x={Math.min(W - 60, waspada.x2 + 8 * CW - 34)} y={waspada.y2 + 10} fontSize={7} fill="#dc2626" fontWeight={700}>BERTINDAK</text>
                  </>
                )}
                {obs.filter((o) => o.pembukaan !== undefined && o.pembukaan !== null).map((o) => (
                  <text key={`x${o.id}`} x={cx(o)} y={bukaY(o.pembukaan!) + 3.5} fontSize={11} textAnchor="middle" fontWeight={800}>×</text>
                ))}
                {/* Penurunan kepala dipetakan ke skala 5/5 (atas) … 0/5 (bawah) di kiri grafik. */}
                {obs.filter((o) => penurunanAngka(o.penurunan) !== null).map((o) => (
                  <circle key={`o${o.id}`} cx={cx(o)} cy={bukaY(penurunanAngka(o.penurunan)!)} r={3} fill="#fff" stroke="#111" strokeWidth={1} />
                ))}
              </Panel>

              {/* Waktu */}
              <Panel judul="Jam" tinggi={14}>
                {Array.from({ length: JAM }, (_, h) => (
                  <text key={h} x={L + h * 2 * CW + 2} y={10} fontSize={6.5}>{jam(new Date(mulai.getTime() + h * 3_600_000))}</text>
                ))}
              </Panel>

              {/* Kontraksi */}
              <Panel judul="Kontraksi /10 mnt" tinggi={44}>
                <defs>
                  <pattern id="arsir" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <line x1="0" y1="0" x2="0" y2="3" stroke="#111" strokeWidth="1" />
                  </pattern>
                  <pattern id="titik" width="3" height="3" patternUnits="userSpaceOnUse">
                    <circle cx="1.5" cy="1.5" r="0.6" fill="#111" />
                  </pattern>
                </defs>
                {[1, 2, 3, 4, 5].map((v) => (
                  <g key={v}>
                    <line x1={L} x2={W - 6} y1={44 - v * 8} y2={44 - v * 8} stroke="#ddd" strokeWidth={0.4} />
                    <text x={L - 8} y={44 - v * 8 + 6} fontSize={6}>{v}</text>
                  </g>
                ))}
                {obs.filter((o) => o.his_frekuensi).map((o) => {
                  const fill = (o.his_durasi ?? 0) > 40 ? "#111" : (o.his_durasi ?? 0) >= 20 ? "url(#arsir)" : "url(#titik)";
                  const x0 = L + kolomDari(mulai, o.waktu) * CW + 0.6;
                  return Array.from({ length: Math.min(5, o.his_frekuensi!) }, (_, b) => (
                    <rect key={`${o.id}-${b}`} x={x0} y={44 - (b + 1) * 8 + 0.6} width={CW - 1.2} height={7} fill={fill} stroke="#111" strokeWidth={0.4} />
                  ));
                })}
              </Panel>

              {/* Oksitosin */}
              <Panel judul="Oksitosin" tinggi={16}>
                {obs.filter((o) => o.oksitosin).map((o) => (
                  <text key={o.id} x={cx(o)} y={11} fontSize={5.5} textAnchor="middle">{o.oksitosin!.slice(0, 8)}</text>
                ))}
              </Panel>

              {/* Nadi & TD */}
              <Panel judul="Nadi ● · TD ↕" tinggi={140}>
                {[60, 80, 100, 120, 140, 160, 180].map((v) => (
                  <g key={v}>
                    <line x1={L} x2={W - 6} y1={nadiY(v)} y2={nadiY(v)} stroke="#ddd" strokeWidth={0.4} />
                    <text x={L - 16} y={nadiY(v) + 2.5} fontSize={6.5}>{v}</text>
                  </g>
                ))}
                {obs.map((o) => {
                  const [s, d] = (o.td_ibu ?? "").split("/").map(Number);
                  return (
                    <g key={o.id}>
                      {s > 0 && d > 0 && <line x1={cx(o)} x2={cx(o)} y1={nadiY(Math.min(180, s))} y2={nadiY(Math.max(60, d))} stroke="#111" strokeWidth={1.4} markerEnd="" />}
                      {o.nadi_ibu && <circle cx={cx(o)} cy={nadiY(Math.max(60, Math.min(180, o.nadi_ibu)))} r={2.2} fill="#111" />}
                    </g>
                  );
                })}
              </Panel>

              {/* Suhu */}
              <Panel judul="Suhu °C" tinggi={16}>
                {obs.filter((o) => o.suhu_ibu).map((o) => (
                  <text key={o.id} x={cx(o)} y={11} fontSize={6} textAnchor="middle">{angka(o.suhu_ibu, 1)}</text>
                ))}
              </Panel>
            </div>
          )}

          <p className="mt-2 text-[7.5pt]">
            Ketuban: U utuh · J jernih · M mekonium · D darah · K kering. Molase 0–3. Pembukaan melewati garis waspada → pertimbangkan rujukan / tindakan sesuai
            SPO; mencapai garis bertindak → tindakan segera.
          </p>

          {obs.length > 0 && (
            // Tabel boleh berlanjut ke halaman berikutnya (header berulang); baris tidak terbelah.
            <table className="mt-2 w-full border-collapse text-[7.5pt] leading-snug">
              <thead>
                <tr className="bg-black/5" style={exact}>
                  {["Waktu", "Kala", "Buka (cm)", "Turun", "DJJ", "His", "Ketuban", "TD", "Nadi", "Suhu", "Catatan", "Petugas"].map((h) => (
                    <th key={h} className={`border border-black/40 px-1 py-0.5 text-left ${h === "Petugas" ? "w-[26mm]" : h === "Catatan" ? "" : "whitespace-nowrap"}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {obs.map((o, i) => (
                  <tr key={o.id} className="break-inside-avoid align-top">
                    {/* Tanggal hanya bila berganti hari → kolom waktu ringkas (dulu "06 / Nov / 2026, / 02:30" 4 baris). */}
                    <td className="whitespace-nowrap border border-black/40 px-1">
                      {i === 0 || o.waktu.slice(0, 10) !== obs[i - 1].waktu.slice(0, 10) ? (
                        <>
                          {tanggalSingkat(o.waktu)}
                          <br />
                        </>
                      ) : null}
                      {jam(o.waktu)}
                    </td>
                    <td className="whitespace-nowrap border border-black/40 px-1">{o.kala ?? ""}</td>
                    <td className="border border-black/40 px-1">{o.pembukaan ?? ""}</td>
                    <td className="border border-black/40 px-1">{o.penurunan ?? ""}</td>
                    <td className="border border-black/40 px-1">{o.djj ?? ""}</td>
                    <td className="border border-black/40 px-1">{o.his_frekuensi ? `${o.his_frekuensi}×/${o.his_durasi ?? "-"}″` : ""}</td>
                    <td className="border border-black/40 px-1">{o.ketuban?.slice(0, 1) ?? ""}</td>
                    <td className="border border-black/40 px-1">{o.td_ibu ?? ""}</td>
                    <td className="border border-black/40 px-1">{o.nadi_ibu ?? ""}</td>
                    <td className="border border-black/40 px-1">{o.suhu_ibu == null ? "" : angka(o.suhu_ibu, 1)}</td>
                    <td className="border border-black/40 px-1">{o.catatan ?? ""}</td>
                    <td className="border border-black/40 px-1">{o.petugas_nama ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div className="mt-4 grid grid-cols-2">
            <div />
            <TtdKolom role="Bidan / Penolong Persalinan" date={obs.at(-1)?.waktu ?? null} city={settings.data?.dokumen.kota_ttd} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
