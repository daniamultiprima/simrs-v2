"use client";

/** Cetak LEMBAR KONSULTASI (permintaan + jawaban) untuk berkas rekam medis. */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { labelJenis, labelRekomendasi, useKonsul } from "./api";

function Kotak({ judul, children }: { judul: string; children?: string | null }) {
  return (
    <div className="avoid-break mb-3">
      <p className="text-[10pt] font-bold">{judul}</p>
      <p className="min-h-12 whitespace-pre-wrap rounded border border-black/40 px-2 py-1.5 text-[10pt]">{children || "-"}</p>
    </div>
  );
}

export function CetakKonsul({ id }: { id: number }) {
  const { data: k, isLoading, error } = useKonsul(id);
  const settings = useAllSettings();
  const kota = settings.data?.dokumen.kota_ttd;
  return (
    <PrintDocument title="LEMBAR KONSULTASI" subtitle={k ? `${labelJenis(k.jenis)}${k.urgensi === "CITO" ? " — CITO" : ""}` : undefined} nomor={k?.no_konsul} loading={isLoading} error={error ? errorMessage(error) : null}>
      {k && (
        <>
          {k.status === "BATAL" && <p className="mb-3 border-2 border-red-600 p-2 text-center font-bold text-red-700">DIBATALKAN — {k.alasan_batal}</p>}
          <PatientBox
            rows={[
              ["Nama pasien", k.pasien_nama],
              ["No. RM", k.no_rm],
              ["Tgl lahir / umur", `${tanggal(k.tanggal_lahir)} / ${umur(k.tanggal_lahir)}`],
              ["Jenis kelamin", jenisKelamin(k.jenis_kelamin)],
              ["No. registrasi", k.no_registrasi],
              ["Waktu permintaan", tanggalJam(k.created_at)],
            ]}
          />
          <p className="mb-2 text-[10pt]">
            Dari: <b>{k.dari_nama}</b> ({k.dari_unit_nama}) &nbsp;→&nbsp; Kepada: <b>{k.ke_nama ?? "-"}</b>
            {k.ke_unit_nama ? ` (${k.ke_unit_nama})` : ""}
          </p>
          <Kotak judul="Pertanyaan / alasan konsultasi">{k.pertanyaan}</Kotak>
          <div className="avoid-break">
            <Kotak judul="Ringkasan klinis">{k.ringkasan_klinis}</Kotak>
            <Signature role="Dokter peminta" name={k.dari_nama} date={k.created_at} city={kota} />
          </div>

          {/* Bagian JAWABAN utuh satu blok: bila tidak muat, seluruh jawaban pindah ke halaman 2
              (bukan terbelah dengan tanda tangan konsulen sendirian). */}
          <div className="avoid-break">
            <hr className="my-5 border-black/40" />
            <p className="mb-2 text-[11pt] font-bold">JAWABAN KONSULTASI {k.dijawab_at ? `— ${tanggalJam(k.dijawab_at)}` : ""}</p>
            <Kotak judul="Temuan / hasil pemeriksaan">{k.jawaban_temuan}</Kotak>
            <Kotak judul="Saran / rekomendasi terapi">{k.jawaban_saran}</Kotak>
            <p className="text-[10pt]">Tindak lanjut: <b>{k.status === "DIJAWAB" ? labelRekomendasi(k.rekomendasi) : "-"}</b></p>
            <Signature role="Dokter konsulen" name={k.penjawab_nama ?? k.ke_nama} date={k.dijawab_at} city={kota} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
