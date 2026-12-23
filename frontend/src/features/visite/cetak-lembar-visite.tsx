"use client";

/** Cetak LEMBAR VISITE DOKTER satu kunjungan rawat inap (berkas RM & bukti jasa visite). */
import { errorMessage } from "@/lib/api";
import { jam, jenisKelamin, tanggal, tanggalSingkat, umur } from "@/lib/format";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import { PERAN_VISITE, useVisiteKunjungan } from "./api";

export function CetakLembarVisite({ kunjunganId }: { kunjunganId: number }) {
  const { data, isLoading, error } = useVisiteKunjungan(kunjunganId);
  const k = data?.kunjungan;
  return (
    <PrintDocument title="LEMBAR VISITE DOKTER" loading={isLoading} error={error ? errorMessage(error) : null}>
      {k && data && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", k.pasien_nama],
              ["No. RM", k.no_rm],
              ["Tgl lahir / umur", `${tanggal(k.tanggal_lahir)} / ${umur(k.tanggal_lahir)}`],
              ["Jenis kelamin", jenisKelamin(k.jenis_kelamin)],
              ["No. registrasi", k.no_registrasi],
              ["Masuk / pulang", `${tanggal(k.waktu_mulai)} – ${k.waktu_selesai ? tanggal(k.waktu_selesai) : "dirawat"}`],
            ]}
          />
          <table className="w-full border-collapse text-[9.5pt]">
            <thead>
              <tr className="bg-black/5">
                {["No", "Tanggal", "Jam", "Dokter", "Peran", "Catatan", "Paraf"].map((h) => (
                  <th key={h} className="border border-black/40 px-1.5 py-1 text-left">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((v, i) => (
                <tr key={v.id} className="avoid-break align-top">
                  <td className="border border-black/40 px-1.5 py-1 text-center">{i + 1}</td>
                  <td className="whitespace-nowrap border border-black/40 px-1.5 py-1">{tanggalSingkat(v.waktu)}</td>
                  <td className="border border-black/40 px-1.5 py-1">{jam(v.waktu)}</td>
                  <td className="border border-black/40 px-1.5 py-1">{v.dokter_nama}{v.spesialisasi ? `, ${v.spesialisasi}` : ""}</td>
                  <td className="border border-black/40 px-1.5 py-1">{PERAN_VISITE.find((x) => x.value === v.peran)?.label}</td>
                  <td className="border border-black/40 px-1.5 py-1">{v.catatan ?? ""}</td>
                  <td className="h-8 w-20 border border-black/40 px-1.5 py-1" />
                </tr>
              ))}
              {!data.items.length && (
                <tr><td colSpan={7} className="border border-black/40 px-2 py-4 text-center">Belum ada visite tercatat.</td></tr>
              )}
            </tbody>
          </table>
          <p className="mt-2 text-[8.5pt]">Jumlah visite: {data.items.length}</p>
        </>
      )}
    </PrintDocument>
  );
}
