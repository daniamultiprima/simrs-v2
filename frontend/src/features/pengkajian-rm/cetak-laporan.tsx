"use client";

/**
 * Cetak LAPORAN HASIL PENGKAJIAN REKAM MEDIS (MRMIK 12): metodologi sampel, ringkasan skor,
 * kelengkapan per butir, mutu isi per butir, rekap per unit & DPJP, kesimpulan/RTL.
 * Tidak memuat identitas pasien (laporan agregat).
 */
import { errorMessage } from "@/lib/api";
import { angka, tanggal } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";
import { LABEL_JENIS, LABEL_METODE, persen, useLaporan } from "./api";

const TH = "border border-black/40 px-1.5 py-1 text-left";
const TD = "border border-black/40 px-1.5 py-1 align-top";
const TDR = `${TD} text-right tabular-nums`;

function Rekap({ judul, rows, kunci }: { judul: string; rows: { jumlah: number; rata_kuantitatif: number | null; rata_kualitatif: number | null; persen_lengkap: number | null }[]; kunci: (r: never) => string }) {
  return (
    <>
      <h3 className="mb-1 mt-4 font-bold [break-after:avoid]">{judul}</h3>
      <table className="w-full border-collapse text-[9pt]">
        <thead>
          <tr className="bg-black/5">
            {[judul.replace("Rekap per ", ""), "RM", "Kelengkapan", "Mutu isi", "RM lengkap"].map((h) => (
              <th key={h} className={TH}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="break-inside-avoid">
              <td className={TD}>{kunci(r as never)}</td>
              <td className={TDR}>{angka(r.jumlah)}</td>
              <td className={TDR}>{persen(r.rata_kuantitatif)}</td>
              <td className={TDR}>{persen(r.rata_kualitatif)}</td>
              <td className={TDR}>{persen(r.persen_lengkap)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function CetakLaporanPengkajian({ id }: { id: number }) {
  const { data: l, isLoading, error } = useLaporan(id);
  const p = l?.pengkajian;
  return (
    <PrintDocument title="LAPORAN HASIL PENGKAJIAN REKAM MEDIS" nomor={p?.no_pengkajian} loading={isLoading} error={error ? errorMessage(error) : null}>
      {l && p && (
        <div className="text-[10pt]">
          <table className="mb-3 w-full text-[10pt]">
            <tbody>
              {[
                ["Judul", p.judul],
                ["Periode (tanggal pulang)", `${tanggal(p.periode_dari)} s.d. ${tanggal(p.periode_sampai)}`],
                ["Jenis kunjungan", p.jenis_kunjungan.map((j) => LABEL_JENIS[j]).join(", ")],
                ["Metode sampling", `${LABEL_METODE[p.metode]} · seed ${p.seed} (dapat diulang)`],
                ["Populasi · sampel", `${angka(p.populasi)} rekam medis · ${angka(p.jumlah_sampel)} sampel · ${angka(l.ringkasan.jumlah_dikaji)} selesai dikaji`],
                ["Status", p.status === "SELESAI" ? `Selesai (${tanggal(p.selesai_at)})` : "Berjalan — hasil sementara"],
              ].map(([k, v]) => (
                <tr key={k}>
                  <td className="w-52 py-0.5 align-top">{k}</td>
                  <td className="py-0.5">: {v}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className="mb-1 font-bold">A. Ringkasan</h3>
          <table className="w-full border-collapse text-[10pt]">
            <tbody>
              <tr>
                <td className={TD}>Rata-rata kelengkapan (kuantitatif)</td>
                <td className={TDR}>{persen(l.ringkasan.rata_kuantitatif)}</td>
                <td className={TD}>Rata-rata mutu isi (kualitatif)</td>
                <td className={TDR}>{persen(l.ringkasan.rata_kualitatif)}</td>
                <td className={TD}>RM lengkap 100%</td>
                <td className={TDR}>{persen(l.ringkasan.persen_lengkap)}</td>
              </tr>
            </tbody>
          </table>

          <h3 className="mb-1 mt-4 font-bold [break-after:avoid]">B. Kelengkapan per butir (Ya / Tidak / NA)</h3>
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="bg-black/5">
                {["No", "Butir", "Ya", "Tidak", "NA", "% Ya"].map((h) => (
                  <th key={h} className={TH}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {l.per_butir_kuantitatif.map((b, i) => (
                <tr key={b.kode} className="break-inside-avoid">
                  <td className={TD}>{i + 1}</td>
                  <td className={TD}>{b.label}</td>
                  <td className={TDR}>{b.ya}</td>
                  <td className={TDR}>{b.tidak}</td>
                  <td className={TDR}>{b.na}</td>
                  <td className={TDR}>{persen(b.persen_ya)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className="mb-1 mt-4 font-bold [break-after:avoid]">C. Mutu isi per butir (skor 1–4)</h3>
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="bg-black/5">
                {["No", "Butir", "Dinilai", "Rata-rata", "%", "Sebaran 1/2/3/4"].map((h) => (
                  <th key={h} className={TH}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {l.per_butir_kualitatif.map((b, i) => (
                <tr key={b.kode} className="break-inside-avoid">
                  <td className={TD}>{i + 1}</td>
                  <td className={TD}>{b.label}</td>
                  <td className={TDR}>{b.dinilai}</td>
                  <td className={TDR}>{b.rata_skor == null ? "-" : angka(b.rata_skor, 2)}</td>
                  <td className={TDR}>{persen(b.persen)}</td>
                  <td className={TDR}>{b.sebaran.join(" / ")}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <Rekap judul="D. Rekap per unit" rows={l.per_unit} kunci={(r: { unit_nama: string }) => r.unit_nama} />
          <Rekap judul="E. Rekap per DPJP" rows={l.per_dpjp} kunci={(r: { dokter_nama: string }) => r.dokter_nama} />

          <h3 className="mb-1 mt-4 font-bold [break-after:avoid]">F. Kesimpulan & rencana tindak lanjut</h3>
          <p className="min-h-16 whitespace-pre-line rounded border border-black/30 p-2">{p.kesimpulan || "—"}</p>

          <div className="mt-6 grid grid-cols-2 gap-6">
            <TtdKolom role="Kepala Instalasi Rekam Medis" date={p.selesai_at ?? null} />
            <TtdKolom role="Mengetahui, Direktur" />
          </div>
        </div>
      )}
    </PrintDocument>
  );
}
