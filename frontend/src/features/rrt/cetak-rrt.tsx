"use client";

/**
 * CETAK CATATAN AKTIVASI TIM REAKSI CEPAT / CODE BLUE — /cetak/rrt/<id>
 * Format dokumen "rrt-aktivasi" (registri backend config/dokumen/25-klinis-kritis.js).
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggalJam, umur } from "@/lib/format";
import { PrintDocument, PatientBox, Signature, useAllSettings } from "@/components/print/print-layout";
import { LABEL_HASIL, LABEL_JENIS, STATUS_RRT, lamaDetik, lokasiRrt, useRrt } from "./api";

export function CetakRrt({ id }: { id: number }) {
  const { data: a, isLoading, error } = useRrt(id);
  const settings = useAllSettings();
  const ketua = a?.anggota_tim?.find((n) => /ketua/i.test(n))?.replace(/\s*\(ketua\)\s*/i, "") ?? null;

  return (
    <PrintDocument title="CATATAN AKTIVASI TIM REAKSI CEPAT / CODE BLUE" nomor={a?.no_aktivasi} loading={isLoading} error={error ? errorMessage(error) : null}>
      {a && (
        <>
          <PatientBox
            rows={[
              ["Jenis aktivasi", `${LABEL_JENIS[a.jenis]} (${a.pemicu === "NEWS2" ? `otomatis NEWS2 ${a.skor_news2 ?? ""}` : "manual"})`],
              ["Status", STATUS_RRT[a.status].label],
              ["Lokasi", lokasiRrt(a)],
              ["Pasien", a.pasien_nama ?? "Bukan pasien terdaftar"],
              ["No. RM", a.no_rm],
              ["Umur / JK", a.tanggal_lahir ? `${umur(a.tanggal_lahir)} / ${jenisKelamin(a.jenis_kelamin)}` : "-"],
              ["No. registrasi", a.no_registrasi],
              ["DPJP", a.dpjp_nama || "-"],
            ]}
          />
          <p className="font-bold">Kronologi</p>
          <table className="mb-4 w-full border-collapse text-[10pt]">
            <thead>
              <tr>
                <th className="border border-black/40 px-2 py-1 text-left">Tahap</th>
                <th className="border border-black/40 px-2 py-1 text-left">Waktu</th>
                <th className="border border-black/40 px-2 py-1 text-left">Petugas</th>
                <th className="border border-black/40 px-2 py-1 text-left">Sejak aktivasi</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["Diaktifkan", a.diaktifkan_at, a.diaktifkan_nama ?? "Sistem (NEWS2)", null],
                ["Diterima tim", a.diterima_at, a.diterima_nama, a.detik_terima],
                ["Tim tiba di lokasi", a.tiba_at, null, a.detik_tiba],
                [a.status === "BATAL" ? "Dibatalkan" : "Selesai", a.selesai_at, a.diselesaikan_nama, null],
              ].map(([tahap, w, oleh, lama]) => (
                <tr key={String(tahap)}>
                  <td className="border border-black/40 px-2 py-1 font-semibold">{tahap}</td>
                  <td className="border border-black/40 px-2 py-1">{w ? tanggalJam(String(w)) : "-"}</td>
                  <td className="border border-black/40 px-2 py-1">{oleh ?? "-"}</td>
                  <td className="border border-black/40 px-2 py-1">{lama !== null && lama !== undefined ? lamaDetik(Number(lama)) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="mb-4 w-full border-collapse text-[10pt]">
            <tbody>
              {[
                ["Keterangan / pemicu", a.keterangan],
                ["Tindakan", a.tindakan],
                ["Luaran", a.hasil ? LABEL_HASIL[a.hasil] : null],
                ["Anggota tim", a.anggota_tim?.length ? a.anggota_tim.join(", ") : null],
                ["Catatan", a.catatan],
                ...(a.status === "BATAL" ? [["Alasan pembatalan", a.alasan_batal]] : []),
              ].map(([k, v]) => (
                <tr key={String(k)} className="align-top">
                  <td className="w-48 border border-black/40 px-2 py-1 font-semibold">{k}</td>
                  <td className="whitespace-pre-line border border-black/40 px-2 py-1">{v || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Signature role="Ketua Tim" name={ketua} date={a.selesai_at ?? a.diaktifkan_at} city={settings.data?.dokumen.kota_ttd} />
        </>
      )}
    </PrintDocument>
  );
}
