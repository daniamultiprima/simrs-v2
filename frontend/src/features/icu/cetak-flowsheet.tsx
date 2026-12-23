"use client";

/**
 * CETAK LEMBAR OBSERVASI INTENSIF (FLOWSHEET 24 JAM) — /cetak/icu-flowsheet/<kunjunganId>?tanggal=&jam_mulai=
 * Format dokumen "icu-flowsheet" (A4 lanskap, registri backend config/dokumen/25-klinis-kritis.js).
 */
import { useSearchParams } from "next/navigation";
import { errorMessage } from "@/lib/api";
import { jam, jenisKelamin, tanggalHari, tanggalJam, umur } from "@/lib/format";
import { PrintDocument, PatientBox, Signature, useAllSettings } from "@/components/print/print-layout";
import { LABEL_JENIS_SKOR, LABEL_SATUAN_DOSIS, fmt, useFlowsheet, type JenisSkor } from "./api";
import { FlowsheetGrid, RingkasanBalans } from "./flowsheet-grid";

export function CetakFlowsheet({ id }: { id: number }) {
  const sp = useSearchParams();
  const tanggal = /^\d{4}-\d{2}-\d{2}$/.test(sp.get("tanggal") ?? "") ? (sp.get("tanggal") as string) : undefined;
  const jm = Number(sp.get("jam_mulai") ?? 7);
  const jamMulai = Number.isInteger(jm) && jm >= 0 && jm <= 23 ? jm : 7;
  const { data: fs, isLoading, error } = useFlowsheet(id, tanggal, jamMulai);
  const settings = useAllSettings();
  const p = fs?.pasien;

  return (
    <PrintDocument
      title="LEMBAR OBSERVASI INTENSIF (FLOWSHEET 24 JAM)"
      subtitle={fs ? `${tanggalHari(fs.periode.tanggal)} · ${tanggalJam(fs.periode.dari)} s.d. ${tanggalJam(fs.periode.sampai)}` : undefined}
      nomor={p?.no_registrasi}
      loading={isLoading}
      error={error ? errorMessage(error) : null}
      width="297mm"
    >
      {fs && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", p?.pasien_nama],
              ["No. RM", p?.no_rm],
              ["Umur / JK", p ? `${umur(p.tanggal_lahir)} / ${jenisKelamin(p.jenis_kelamin)}` : "-"],
              ["Ruang / bed", p ? [p.unit_nama, p.kamar_nama, p.bed_kode].filter(Boolean).join(" / ") : "-"],
              ["DPJP", p?.dpjp_nama],
              ["Diagnosis utama", p?.diagnosa_utama],
              ["Alergi", p?.alergi || "Tidak ada"],
              ["Berat badan", p?.berat_badan ? `${fmt(p.berat_badan, 1)} kg` : "-"],
            ]}
          />
          <div className="mb-2">
            <RingkasanBalans fs={fs} cetak />
          </div>
          <FlowsheetGrid fs={fs} cetak />
          <div className="avoid-break mt-2 grid grid-cols-2 gap-4 text-[7.5pt]">
            <div>
              <p className="font-bold">Infus kontinu & titrasi</p>
              {fs.infus.length ? (
                <table className="w-full border-collapse">
                  <tbody>
                    {fs.infus.map((i) => (
                      <tr key={i.id} className="align-top">
                        <td className="w-40 border border-black/40 px-1 py-0.5 font-semibold">
                          {i.obat}
                          <br />
                          <span className="font-normal">{[i.sediaan, LABEL_SATUAN_DOSIS[i.satuan_dosis]].filter(Boolean).join(" · ")}</span>
                        </td>
                        <td className="border border-black/40 px-1 py-0.5">
                          {i.titrasi.map((t) => `${jam(t.waktu)} ${t.dosis !== null ? `${fmt(t.dosis, 3)}·` : ""}${fmt(t.laju_ml_jam, 2)} mL/j`).join("; ")}
                          {i.selesai_at ? ` — henti ${tanggalJam(i.selesai_at)}` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p>-</p>
              )}
            </div>
            <div>
              <p className="font-bold">Skor keparahan terakhir</p>
              <table className="w-full border-collapse">
                <tbody>
                  {(["SOFA", "APACHE_II", "QSOFA"] as JenisSkor[]).map((j) => {
                    const s = fs.skor_terakhir[j];
                    return (
                      <tr key={j}>
                        <td className="w-24 border border-black/40 px-1 py-0.5 font-semibold">{LABEL_JENIS_SKOR[j]}</td>
                        <td className="border border-black/40 px-1 py-0.5">
                          {s ? `${s.skor} (${tanggalJam(s.waktu)})${s.prediksi_mortalitas !== null ? ` · prediksi mortalitas ${fmt(s.prediksi_mortalitas, 1)}%` : ""}` : "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-8 [&>div]:mx-auto">
            <Signature role="Perawat Penanggung Jawab" city={settings.data?.dokumen.kota_ttd} date={fs.periode.tanggal} />
            <Signature role="Dokter Penanggung Jawab Pelayanan" name={p?.dpjp_nama || null} city={settings.data?.dokumen.kota_ttd} date={fs.periode.tanggal} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
