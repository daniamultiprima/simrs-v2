"use client";

/**
 * CETAK SURAT KETERANGAN MEMBUTUHKAN PELAYANAN KESEHATAN — peserta JKN nonaktif sementara, untuk
 * Dinas Sosial sebagai dasar usulan reaktivasi kepesertaan (SE Dirjen Keslan HK.02.02/D/539/2026).
 * Identitas lengkap (NIK, No. kartu) memang wajib tampil pada surat resmi; akses tercatat (CETAK).
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import type { SuratJknTertunda } from "./penjaminan-api";

const JENIS: Record<string, string> = { RJ: "rawat jalan", IGD: "gawat darurat", RI: "rawat inap" };

export function CetakSuratJknTertunda({ id }: { id: number }) {
  const { data: s, isLoading, error } = useQuery({
    queryKey: ["penjaminan", "jkn", "surat", id],
    queryFn: ({ signal }) => api.get<SuratJknTertunda>(`/kontrak/penjaminan/jkn-tertunda/${id}/surat`, undefined, signal),
    enabled: id > 0,
  });
  const { data: settings } = useAllSettings();
  const rs = settings?.rumah_sakit;

  return (
    <PrintDocument title="SURAT KETERANGAN MEMBUTUHKAN PELAYANAN KESEHATAN" nomor={s?.surat_no} loading={isLoading} error={error ? errorMessage(error) : null} kode="surat-jkn-tertunda">
      {s && rs && (
        <div className="space-y-4 text-[10.5pt] leading-relaxed">
          <p>
            Kepada Yth.<br />
            <b>Kepala {s.dinsos_tujuan ?? "Dinas Sosial"}</b><br />
            di tempat
          </p>
          <p>Yang bertanda tangan di bawah ini, pimpinan {rs.nama}, menerangkan bahwa:</p>
          <PatientBox
            rows={[
              ["Nama", s.pasien_nama],
              ["No. rekam medis", s.no_rm],
              ["NIK", s.nik ?? "-"],
              ["No. kartu JKN", s.no_kartu],
              ["Tanggal lahir / jenis kelamin", `${tanggal(s.tanggal_lahir)} / ${jenisKelamin(s.jenis_kelamin)}`],
              ["Alamat", s.alamat ?? "-"],
              ["Segmen peserta", s.jenis_peserta ?? "-"],
            ]}
          />
          <p>
            adalah pasien yang sedang menjalani pelayanan {JENIS[s.kunjungan_jenis] ?? "kesehatan"} di {rs.nama}
            {s.unit_nama ? ` (${s.unit_nama})` : ""} sejak {tanggal(s.waktu_daftar)} dengan No. registrasi {s.no_registrasi}, dan
            <b> membutuhkan pelayanan kesehatan lanjutan sesuai indikasi medis</b>.
          </p>
          {s.diagnosis.length > 0 && (
            <div>
              <p>Diagnosis kerja:</p>
              <ul className="ml-5 list-disc">
                {s.diagnosis.map((d) => (
                  <li key={`${d.kode}-${d.tipe}`}>{d.kode} — {d.nama ?? "-"}</li>
                ))}
              </ul>
            </div>
          )}
          <p>
            Berdasarkan data BPJS Kesehatan, status kepesertaan JKN pasien tersebut <b>nonaktif sementara</b>
            {s.keterangan_status ? ` (${s.keterangan_status})` : ""} sejak {tanggal(s.tanggal_nonaktif)}. Sesuai Surat Edaran Direktur Jenderal
            Pelayanan Kesehatan Nomor HK.02.02/D/539/2026, rumah sakit tetap memberikan pelayanan paling lama sampai {tanggal(s.batas_layanan)}.
          </p>
          <p>
            Sehubungan dengan hal tersebut, kami mohon kiranya kepesertaan JKN pasien dapat diusulkan untuk <b>diaktifkan kembali (reaktivasi)</b> agar
            pembiayaan pelayanan kesehatannya dapat dijamin program JKN.
          </p>
          <p>Demikian surat keterangan ini dibuat untuk dipergunakan sebagaimana mestinya.</p>
          <div className="ml-auto w-72">
            <Signature role={`Direktur ${rs.nama_singkat || rs.nama}`} name={rs.direktur || null} nip={rs.no_induk_direktur || null} date={s.surat_tanggal} city={settings?.dokumen.kota_ttd || rs.kota} />
          </div>
          {s.surat_oleh_nama && <p className="text-[8pt] text-gray-500">Disiapkan oleh: {s.surat_oleh_nama}</p>}
        </div>
      )}
    </PrintDocument>
  );
}
