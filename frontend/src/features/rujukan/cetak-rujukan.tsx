"use client";

/**
 * CETAK SURAT RUJUKAN / RUJUK BALIK — kop & tanda tangan mengikuti pengaturan RS.
 * QR berisi nomor rujukan (dapat dipindai faskes tujuan untuk pencocokan).
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { QrCode } from "@/components/media/qr-code";
import { ALASAN_LABEL, TIPE_BPJS_LABEL, useRujukan } from "./api";

function Baris({ label, children }: { label: string; children: React.ReactNode }) {
  if (!children) return null;
  return (
    <div className="avoid-break mb-2">
      <p className="text-[9.5pt] font-bold uppercase tracking-wide">{label}</p>
      <p className="whitespace-pre-wrap">{children}</p>
    </div>
  );
}

export function CetakRujukan({ id }: { id: number }) {
  const { data: r, isLoading, error } = useRujukan(id);
  const { data: settings } = useAllSettings();
  const judul = r?.jenis === "RUJUK_BALIK" ? "SURAT RUJUK BALIK" : r?.arah === "MASUK" ? "CATATAN RUJUKAN MASUK" : "SURAT RUJUKAN";

  return (
    <PrintDocument title={judul} nomor={r?.no_rujukan} loading={isLoading} error={error ? errorMessage(error) : null}>
      {r && (
        <>
          <div className="mb-4 flex items-start justify-between gap-6">
            <div className="text-[10.5pt]">
              <p>Kepada Yth.</p>
              <p className="font-bold">{r.arah === "KELUAR" ? r.faskes_nama : (settings?.rumah_sakit.nama ?? "")}</p>
              {r.poli_tujuan && <p>Bagian / Poli: {r.poli_tujuan}{r.poli_tujuan_kode ? ` (${r.poli_tujuan_kode})` : ""}</p>}
              <p>di tempat</p>
            </div>
            <div className="text-center">
              <QrCode value={r.no_rujukan_bpjs ? `${r.no_rujukan}|${r.no_rujukan_bpjs}` : r.no_rujukan} size={72} />
              <p className="mt-1 text-[8pt]">{r.no_rujukan}</p>
            </div>
          </div>
          {Boolean(r.gawat_darurat) && <p className="mb-2 border border-black px-2 py-1 text-center font-bold">RUJUKAN GAWAT DARURAT</p>}
          <p className="mb-3">Dengan hormat, mohon {r.jenis === "RUJUK_BALIK" ? "pemeriksaan & pengobatan lanjutan" : "pemeriksaan & penanganan lebih lanjut"} terhadap pasien:</p>
          <PatientBox
            rows={[
              ["Nama", r.pasien_nama],
              ["No. RM", r.no_rm],
              ["Jenis kelamin", jenisKelamin(r.jenis_kelamin)],
              ["Tgl. lahir / umur", `${tanggal(r.tanggal_lahir)} (${umur(r.tanggal_lahir)})`],
              ["NIK", r.nik],
              ["No. BPJS", r.no_bpjs],
              ["No. SEP", r.no_sep],
              ["No. rujukan BPJS", r.no_rujukan_bpjs],
              ["Jenis rujukan", r.tipe_bpjs ? TIPE_BPJS_LABEL[r.tipe_bpjs] : r.arah === "KELUAR" ? "Umum / non-BPJS" : null],
              ["Rencana kunjungan", r.tgl_rencana_kunjungan ? tanggal(r.tgl_rencana_kunjungan) : null],
              ["Rujukan berlaku s.d.", r.bpjs_berlaku_sampai ? tanggal(r.bpjs_berlaku_sampai) : null],
              ["Alamat", r.pasien_alamat],
              ["Tanggal rujukan", tanggalJam(r.tanggal_rujukan)],
            ]}
          />
          <Baris label="Alasan rujukan">
            {ALASAN_LABEL[r.alasan]}
            {r.kompetensi_kelompok ? ` — kelompok layanan: ${r.kompetensi_kelompok}` : ""}
          </Baris>
          <Baris label="Diagnosis">{r.diagnosa_kode ? `${r.diagnosa_kode} ${r.diagnosa_nama ?? ""}` : r.diagnosa_teks}</Baris>
          <Baris label="Ringkasan klinis">{r.ringkasan_klinis}</Baris>
          <Baris label="Hasil pemeriksaan penunjang">{r.pemeriksaan_penunjang}</Baris>
          <Baris label="Terapi yang telah diberikan">{r.terapi}</Baris>
          {r.sarana_tujuan && <Baris label="Pemeriksaan / tindakan yang dibutuhkan">{r.sarana_tujuan}</Baris>}
          <Baris label="Kondisi saat dirujuk">
            {[r.kondisi_stabil === null || r.kondisi_stabil === undefined ? null : r.kondisi_stabil ? "Stabil" : "Tidak stabil", r.kondisi_saat_dirujuk].filter(Boolean).join(" — ")}
          </Baris>
          <Baris label="Tindakan stabilisasi">{r.tindakan_stabilisasi}</Baris>
          {(r.transportasi || r.pendamping) && (
            <Baris label="Pengantaran">
              {[r.transportasi, r.pendamping && `didampingi ${r.pendamping}`].filter(Boolean).join(", ")}
            </Baris>
          )}
          {r.kontak_tujuan_nama && <Baris label="Telah dikonfirmasi kepada">{`${r.kontak_tujuan_nama}${r.kontak_tujuan_waktu ? ` (${tanggalJam(r.kontak_tujuan_waktu)})` : ""}`}</Baris>}
          <p className="mt-4">Atas perhatian dan kerja samanya kami ucapkan terima kasih.</p>
          <Signature role="Dokter Perujuk" name={r.dokter_nama} city={settings?.dokumen.kota_ttd || settings?.rumah_sakit.kota} date={r.tanggal_rujukan} />
          {r.dokter_sip && <p className="ml-auto w-64 text-center text-[10pt]">SIP. {r.dokter_sip}</p>}
        </>
      )}
    </PrintDocument>
  );
}
