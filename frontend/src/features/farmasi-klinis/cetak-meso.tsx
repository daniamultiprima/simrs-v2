"use client";

/**
 * FORMULIR PELAPORAN EFEK SAMPING OBAT (MESO) — tata letak mengikuti formulir kuning BPOM:
 * informasi pasien (inisial), penyakit utama & kondisi lain, ESO, obat (dicurigai ditandai),
 * keterangan tambahan & data lab, kausalitas Naranjo, informasi pelapor. Disalin ke portal
 * e-MESO (https://e-meso.pom.go.id) atau dikirim ke Pusat MESO Nasional.
 */
import { errorMessage } from "@/lib/api";
import { angka, inisial, jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature } from "@/components/print/print-layout";
import { KESUDAHAN, KRITERIA_SERIUS, NARANJO_KATEGORI, useMeso, useNaranjo, type KondisiLain } from "./api";

const HAMIL = { TIDAK: "Tidak hamil", YA: "Hamil", TIDAK_TAHU: "Tidak tahu" } as const;
const JAWABAN = { YA: "Ya", TIDAK: "Tidak", TIDAK_TAHU: "Tidak tahu" } as const;
const KONDISI: [keyof Omit<KondisiLain, "lainnya">, string][] = [
  ["gangguan_ginjal", "Gangguan ginjal"],
  ["gangguan_hati", "Gangguan hati"],
  ["alergi", "Alergi"],
  ["kondisi_medis_lain", "Kondisi medis lain"],
];
const kotak = (v: boolean) => (v ? "☒" : "☐");
const th = "border border-black/50 px-1.5 py-1 text-left";
const td = "border border-black/40 px-1.5 py-0.5 align-top";

function Judul({ children }: { children: React.ReactNode }) {
  return <p className="mb-1 mt-3 bg-black/[0.06] px-1.5 py-0.5 text-[9.5pt] font-bold" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>{children}</p>;
}

export function CetakMeso({ id }: { id: number }) {
  const { data: m, isLoading, error } = useMeso(Number.isFinite(id) && id > 0 ? id : null);
  const naranjo = useNaranjo();
  const salah = !Number.isFinite(id) || id <= 0 ? "Nomor laporan tidak valid" : error ? errorMessage(error) : null;
  // Umur saat ESO terjadi (formulir BPOM), bukan umur hari ini.
  const pada = m ? new Date(`${m.tanggal_mula}T00:00:00`) : undefined;

  return (
    <PrintDocument title="FORMULIR PELAPORAN EFEK SAMPING OBAT (MESO)" nomor={m?.no_laporan} loading={isLoading} error={salah}>
      {m && (
        <div className="text-[9pt]">
          {m.status === "BATAL" && <p className="mb-2 rounded border border-black/60 px-2 py-1 font-bold">LAPORAN DIBATALKAN — {m.alasan_batal}</p>}
          {m.status === "DRAF" && <p className="mb-2 rounded border border-black/60 px-2 py-1 font-bold">DRAF — belum difinalkan</p>}
          <Judul>INFORMASI PENDERITA</Judul>
          <PatientBox
            rows={[
              ["Inisial / No. RM", `${inisial(m.pasien_nama)} / ${m.no_rm}`],
              ["Umur saat ESO", umur(m.tanggal_lahir, pada)],
              ["Jenis kelamin", jenisKelamin(m.jenis_kelamin)],
              ["Kehamilan", m.jenis_kelamin === "P" ? (m.hamil ? HAMIL[m.hamil] : "-") : "-"],
              ["Suku", m.suku ?? "-"],
              ["Pekerjaan", m.pekerjaan ?? "-"],
              ["Berat badan", m.berat_badan_kg != null ? `${angka(m.berat_badan_kg, 1)} kg` : "-"],
              ["No. registrasi", m.no_registrasi ?? "-"],
            ]}
          />

          <Judul>PENYAKIT UTAMA & KONDISI LAIN</Judul>
          <table className="w-full border-collapse">
            <tbody>
              <tr>
                <td className={`${td} w-48`}>Penyakit utama</td>
                <td className={td}>{m.penyakit_utama ?? "-"}</td>
              </tr>
              <tr>
                <td className={td}>Kondisi lain yang menyertai</td>
                <td className={td}>
                  {KONDISI.map(([k, l]) => (
                    <span key={k} className="mr-4 whitespace-nowrap">
                      {kotak(Boolean(m.kondisi_lain?.[k]))} {l}
                    </span>
                  ))}
                  {m.kondisi_lain?.lainnya ? <span>Lainnya: {m.kondisi_lain.lainnya}</span> : null}
                </td>
              </tr>
              <tr>
                <td className={td}>Kesudahan penyakit utama</td>
                <td className={td}>{m.kesudahan_penyakit ? KESUDAHAN[m.kesudahan_penyakit] : "-"}</td>
              </tr>
            </tbody>
          </table>

          <Judul>EFEK SAMPING OBAT (ESO)</Judul>
          <table className="w-full border-collapse">
            <tbody>
              <tr>
                <td className={`${td} w-48`}>Bentuk / manifestasi ESO</td>
                <td className={`${td} whitespace-pre-line`}>{m.manifestasi}</td>
              </tr>
              <tr>
                <td className={td}>Tanggal mula terjadi</td>
                <td className={td}>{tanggal(m.tanggal_mula)}</td>
              </tr>
              <tr>
                <td className={td}>Tanggal berakhir</td>
                <td className={td}>{tanggal(m.tanggal_akhir)}</td>
              </tr>
              <tr>
                <td className={td}>ESO serius</td>
                <td className={td}>
                  {kotak(!m.serius)} Tidak <span className="ml-3">{kotak(Boolean(m.serius))} Ya</span>
                  {m.serius ? (
                    <span className="mt-0.5 block">
                      {(Object.keys(KRITERIA_SERIUS) as (keyof typeof KRITERIA_SERIUS)[]).map((k) => (
                        <span key={k} className="mr-4 whitespace-nowrap">
                          {kotak(Boolean(m.kriteria_serius?.includes(k)))} {KRITERIA_SERIUS[k]}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </td>
              </tr>
              <tr>
                <td className={td}>Kesudahan ESO</td>
                <td className={td}>{m.kesudahan_eso ? KESUDAHAN[m.kesudahan_eso] : "-"}</td>
              </tr>
              <tr>
                <td className={td}>Riwayat ESO yang pernah dialami</td>
                <td className={td}>{m.riwayat_eso ?? "-"}</td>
              </tr>
            </tbody>
          </table>

          <Judul>OBAT</Judul>
          <table className="w-full border-collapse text-[8.5pt]">
            <thead>
              <tr className="bg-black/5" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
                {["No", "Nama obat / dagang", "Bentuk sediaan", "Dicurigai", "Rute", "Dosis", "Frekuensi", "Tgl mula", "Tgl akhir", "Indikasi", "No. batch"].map((h) => (
                  <th key={h} className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {m.obat.map((o, i) => (
                <tr key={i} className="avoid-break">
                  <td className={`${td} text-right`}>{i + 1}</td>
                  <td className={`${td} ${o.dicurigai ? "font-bold" : ""}`}>{o.nama}</td>
                  <td className={td}>{o.bentuk ?? ""}</td>
                  <td className={`${td} text-center`}>{o.dicurigai ? "✓" : ""}</td>
                  <td className={td}>{o.rute ?? ""}</td>
                  <td className={td}>{o.dosis ?? ""}</td>
                  <td className={td}>{o.frekuensi ?? ""}</td>
                  <td className={`${td} whitespace-nowrap`}>{o.tanggal_mula ? tanggal(o.tanggal_mula) : ""}</td>
                  <td className={`${td} whitespace-nowrap`}>{o.tanggal_akhir ? tanggal(o.tanggal_akhir) : ""}</td>
                  <td className={td}>{o.indikasi ?? ""}</td>
                  <td className={td}>{o.no_batch ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <Judul>KETERANGAN TAMBAHAN</Judul>
          <table className="w-full border-collapse">
            <tbody>
              <tr>
                <td className={`${td} w-48`}>Kecepatan timbul ESO, reaksi setelah obat dihentikan, pengobatan</td>
                <td className={`${td} whitespace-pre-line`}>{m.keterangan_tambahan ?? "-"}</td>
              </tr>
              <tr>
                <td className={td}>Data laboratorium</td>
                <td className={`${td} whitespace-pre-line`}>{m.data_lab ?? "-"}</td>
              </tr>
            </tbody>
          </table>

          <div className="avoid-break">
            <Judul>PENILAIAN KAUSALITAS (ALGORITMA NARANJO)</Judul>
            {m.naranjo ? (
              <table className="w-full border-collapse text-[8.5pt]">
                <tbody>
                  {(naranjo.data ?? []).map((p, i) => {
                    const j = m.naranjo?.[i];
                    return (
                      <tr key={p.no}>
                        <td className={`${td} w-6 text-right`}>{p.no}</td>
                        <td className={td}>{p.teks}</td>
                        <td className={`${td} w-20 whitespace-nowrap font-semibold`}>{j ? JAWABAN[j] : "-"}</td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td className={td} colSpan={2}>
                      <b>Total skor</b>
                    </td>
                    <td className={`${td} font-bold`}>{m.naranjo_skor}</td>
                  </tr>
                </tbody>
              </table>
            ) : (
              <p>Belum dinilai.</p>
            )}
            {m.naranjo_kategori && (
              <p className="mt-1">
                Kesimpulan kausalitas: <b>{NARANJO_KATEGORI[m.naranjo_kategori].label}</b>
              </p>
            )}
          </div>

          <Judul>INFORMASI PELAPOR</Judul>
          <PatientBox
            rows={[
              ["Nama pelapor", m.pelapor_nama ?? "-"],
              ["Profesi", m.pelapor_profesi || m.pelapor_profesi_nakes || "-"],
              ["Tanggal laporan", tanggal(m.tanggal_lapor ?? m.created_at)],
              ["No. referensi e-MESO", m.bpom_referensi ? `${m.bpom_referensi} (${tanggalJam(m.dilaporkan_at)})` : "-"],
            ]}
          />
          <p className="text-[8pt]">Kerahasiaan identitas pasien dan pelapor dijaga. Laporan ESO tidak dipakai sebagai bukti malapraktik.</p>
          <Signature role="Pelapor" name={m.pelapor_nama} date={m.tanggal_lapor ?? m.created_at} />
        </div>
      )}
    </PrintDocument>
  );
}
