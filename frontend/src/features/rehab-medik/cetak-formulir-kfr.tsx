"use client";

/**
 * LEMBAR FORMULIR RAWAT JALAN LAYANAN KEDOKTERAN FISIK DAN REHABILITASI —
 * kelengkapan klaim JKN layanan KFR rawat jalan. Isi dari asesmen program;
 * bila `sesiId` diberikan, tanggal pelayanan & tata laksana mengikuti sesi itu
 * dan evaluasi terakhir sebelum/sesudah sesi tersebut.
 */
import type { ReactNode } from "react";
import { errorMessage } from "@/lib/api";
import { tanggal } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { KEPUTUSAN, labelJenis, useProgram } from "./api";

function Baris({ no, label, children }: { no: string; label: string; children?: ReactNode }) {
  return (
    <tr className="align-top">
      <td className="w-8 border border-black/50 px-1.5 py-1 text-center">{no}</td>
      <td className="w-56 border border-black/50 px-1.5 py-1 font-semibold">{label}</td>
      <td className="min-h-8 whitespace-pre-wrap border border-black/50 px-1.5 py-1">{children || "-"}</td>
    </tr>
  );
}

export function CetakFormulirKfr({ id, sesiId }: { id: number; sesiId: number | null }) {
  const { data: p, isLoading, error } = useProgram(id);
  const settings = useAllSettings();
  const sesi = sesiId ? p?.sesi?.find((s) => s.id === sesiId) : null;
  const evaluasi = p?.evaluasi?.filter((e) => !sesi?.sesi_ke || e.sesi_ke <= sesi.sesi_ke).at(-1);
  const tglLayanan = sesi?.tanggal ?? p?.tanggal_asesmen;
  const tataLaksana = sesi ? sesi.tindakan.map((t) => `${labelJenis(t.jenis)}: ${t.modalitas}${t.durasi_menit ? ` (${t.durasi_menit} mnt)` : ""}`).join("\n") : p?.program_terapi.map((t) => `${labelJenis(t.jenis)}: ${t.modalitas}${t.dosis ? ` — ${t.dosis}` : ""}`).join("\n");

  return (
    <PrintDocument
      title="LEMBAR FORMULIR RAWAT JALAN"
      subtitle="LAYANAN KEDOKTERAN FISIK DAN REHABILITASI"
      nomor={p ? `${p.no_program}${sesi?.sesi_ke ? ` / sesi ${sesi.sesi_ke}` : ""}` : undefined}
      loading={isLoading}
      error={error ? errorMessage(error) : null}
    >
      {p && (
        <>
          <p className="mb-1 text-[10pt] font-bold">I. IDENTITAS PASIEN</p>
          <table className="mb-3 w-full border-collapse text-[10pt]">
            <tbody>
              <Baris no="1" label="Nama pasien">{p.pasien_nama}</Baris>
              <Baris no="2" label="Tanggal lahir">{tanggal(p.tanggal_lahir)}</Baris>
              <Baris no="3" label="Alamat">{p.alamat}</Baris>
              <Baris no="4" label="No. RM">{p.no_rm}</Baris>
              <Baris no="5" label="No. kartu / SEP">{[p.no_kartu, p.no_sep].filter(Boolean).join(" / ")}</Baris>
            </tbody>
          </table>
          <p className="mb-1 text-[10pt] font-bold">II. DIISI OLEH DOKTER SpKFR</p>
          <table className="w-full border-collapse text-[10pt]">
            <tbody>
              <Baris no="1" label="Tanggal pelayanan">{tanggal(tglLayanan)}</Baris>
              <Baris no="2" label="Anamnesa">{p.anamnesis}</Baris>
              <Baris no="3" label="Pemeriksaan fisik dan uji fungsi">{p.pemeriksaan_fisik}</Baris>
              <Baris no="4" label="Diagnosis medis (ICD-10)">{[p.icd10_kode, p.icd10_nama ?? p.diagnosis_medis].filter(Boolean).join(" — ")}</Baris>
              <Baris no="5" label="Diagnosis fungsi">
                {[p.diagnosis_fungsi, p.keterbatasan_aktivitas && `Aktivitas: ${p.keterbatasan_aktivitas}`, p.hambatan_partisipasi && `Partisipasi: ${p.hambatan_partisipasi}`].filter(Boolean).join("\n")}
              </Baris>
              <Baris no="6" label="Pemeriksaan penunjang">{p.pemeriksaan_penunjang}</Baris>
              <Baris no="7" label="Tata laksana KFR (ICD-9-CM)">
                {[p.tata_laksana_icd9 && `Kode: ${p.tata_laksana_icd9}`, tataLaksana].filter(Boolean).join("\n")}
              </Baris>
              <Baris no="8" label="Anjuran">{[p.edukasi, `Frekuensi ${p.frekuensi_per_minggu}×/minggu, ${p.jumlah_sesi_rencana} sesi`].filter(Boolean).join("\n")}</Baris>
              <Baris no="9" label="Evaluasi">
                {evaluasi ? `${tanggal(evaluasi.tanggal)} (setelah ${evaluasi.sesi_ke} sesi): ${evaluasi.hasil}\nKeputusan: ${KEPUTUSAN.find((k) => k.value === evaluasi.keputusan)?.label ?? evaluasi.keputusan}` : sesi ? `Nyeri ${sesi.skala_nyeri} ${sesi.nyeri_sebelum ?? "-"} → ${sesi.nyeri_sesudah ?? "-"}${sesi.respon ? `, respon ${sesi.respon.toLowerCase()}` : ""}` : null}
              </Baris>
              <Baris no="10" label="Suspek penyakit akibat kerja">{p.suspek_pak ? "☑ Ya   ☐ Tidak" : "☐ Ya   ☑ Tidak"}</Baris>
            </tbody>
          </table>
          <div className="mt-2 flex justify-between gap-6">
            <div className="w-64 text-center text-[10pt]">
              <p>&nbsp;</p>
              <p className="font-semibold">Pasien / Keluarga</p>
              <div className="h-16" />
              <p className="font-bold underline">{p.pasien_nama}</p>
            </div>
            <Signature role="Dokter Spesialis KFR" name={p.dokter_nama} date={tglLayanan} city={settings.data?.dokumen.kota_ttd} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
