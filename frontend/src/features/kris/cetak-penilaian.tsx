"use client";

/**
 * LEMBAR PENILAIAN 12 KRITERIA KRIS per kamar (bukti verifikasi lapangan / kredensialing).
 * Bukti foto tersimpan sebagai lampiran penilaian dan dicantumkan daftarnya.
 */
import { errorMessage } from "@/lib/api";
import { tanggal, tanggalJam } from "@/lib/format";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import { useLampiran } from "@/components/media/lampiran-panel";
import { TtdKolom } from "@/features/dokumen/ttd";
import { usePenilaianKris } from "./api";

export function CetakPenilaianKris({ id }: { id: number }) {
  const { data: p, isLoading, error } = usePenilaianKris(id);
  const bukti = useLampiran("kamar_kris_penilaian", p?.id);
  return (
    <PrintDocument title="LEMBAR PENILAIAN KELAS RAWAT INAP STANDAR (KRIS)" subtitle="12 kriteria — Perpres 59/2024 Ps. 46A" nomor={p ? `KRIS-${p.id}` : undefined} loading={isLoading} error={error ? errorMessage(error) : null}>
      {p && (
        <>
          <PatientBox
            rows={[
              ["Ruang", p.unit_nama],
              ["Kamar", `${p.kamar_nama} (${p.kamar_kode})`],
              ["Kelas tarif", p.kelas_nama],
              ["Jumlah TT aktif", `${p.jumlah_tt} TT`],
              ["Tanggal verifikasi", tanggal(p.tanggal)],
              ["Tim / petugas penilai", p.penilai],
              ["Skor", `${p.skor} dari 12 kriteria`],
              ["Kesimpulan", p.memenuhi ? "MEMENUHI KRIS" : "BELUM MEMENUHI KRIS"],
            ]}
          />
          <table className="mb-4 w-full border-collapse text-[9.5pt]">
            <thead>
              <tr className="bg-black/5">
                <th className="w-12 border border-black/50 px-2 py-1 text-left">Kode</th>
                <th className="border border-black/50 px-2 py-1 text-left">Kriteria</th>
                <th className="w-24 border border-black/50 px-2 py-1 text-center">Hasil</th>
                <th className="w-48 border border-black/50 px-2 py-1 text-left">Catatan</th>
              </tr>
            </thead>
            <tbody>
              {p.kriteria.map((k) => {
                const h = p.hasil[k.kode];
                return (
                  <tr key={k.kode} className="avoid-break align-top">
                    <td className="border border-black/50 px-2 py-1 font-semibold">{k.kode}</td>
                    <td className="border border-black/50 px-2 py-1">
                      <p className="font-semibold">{k.label}</p>
                      <p className="text-[8.5pt]">{k.detail}</p>
                    </td>
                    <td className="border border-black/50 px-2 py-1 text-center font-semibold">{h?.memenuhi ? "Memenuhi" : "Belum"}</td>
                    <td className="border border-black/50 px-2 py-1">{h?.catatan ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {p.catatan && <p className="mb-3 text-[10pt]">Catatan / rekomendasi: {p.catatan}</p>}
          {bukti.data && bukti.data.length > 0 && (
            <div className="mb-3 text-[9pt]">
              <p className="font-semibold">Bukti terlampir ({bukti.data.length} berkas):</p>
              <ol className="list-decimal pl-5">
                {bukti.data.map((b) => (
                  <li key={b.id}>
                    {b.keterangan ? `${b.keterangan} — ` : ""}
                    {b.nama_asli} ({tanggalJam(b.created_at)})
                  </li>
                ))}
              </ol>
            </div>
          )}
          <p className="text-[8.5pt] text-black/70">Dicatat di SIMRS oleh {p.dibuat_oleh ?? "-"} pada {tanggalJam(p.created_at)}.</p>
          <div className="avoid-break mt-6 grid grid-cols-2 [break-before:avoid]">
            <TtdKolom role="Kepala Ruang" />
            <TtdKolom role="Ketua Tim Penilai" name={p.penilai} date={p.tanggal} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
