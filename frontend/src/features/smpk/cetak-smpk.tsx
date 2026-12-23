"use client";

/**
 * CETAK SERTIFIKAT MEDIS PENYEBAB KEMATIAN (SMPK) — tata letak mengikuti WHO International Form of Medical
 * Certificate of Cause of Death (Bagian I a–d + interval, Bagian II) & Lampiran 1 Playbook SMPK v1.5.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { tanggal, tanggalJam } from "@/lib/format";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";
import { useSmpkOpsi, type Penyebab, type SmpkDetail } from "./api";

const td = "border border-black/50 px-2 py-1 align-top";
const LABEL_BARIS: Record<string, string> = { a: "a. Penyebab langsung", b: "b. karena (akibat dari)", c: "c. karena (akibat dari)", d: "d. karena (akibat dari)" };

export function CetakSmpk({ id }: { id: number }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["smpk", "cetak", id], queryFn: () => api.get<SmpkDetail>(`/smpk/${id}`), enabled: Number.isSafeInteger(id) && id > 0 });
  const { data: o } = useSmpkOpsi();
  const interval = (p: Penyebab) => {
    if (p.interval_nilai != null && p.interval_satuan) return `${Number(p.interval_nilai)} ${o?.satuan_interval[p.interval_satuan] ?? p.interval_satuan}`;
    if (p.interval_teks) return p.interval_teks;
    return "Tidak diketahui";
  };
  const yt = (v?: string | null) => (v ? (o?.ya_tidak as Record<string, string> | undefined)?.[v] ?? v : "-");
  const I = ["a", "b", "c", "d"].map((b) => data?.penyebab.find((p) => p.baris === b) ?? null);
  const II = data?.penyebab.filter((p) => p.baris === "II") ?? [];
  const dasar = data?.lain?.dasar;

  return (
    <PrintDocument title="SERTIFIKAT MEDIS PENYEBAB KEMATIAN" nomor={data?.no_surat} loading={isLoading} error={error ? errorMessage(error) : null} kode="smpk">
      {data && (
        <div className="space-y-3 text-[10pt]">
          <PatientBox
            rows={[
              ["Nama", data.pasien_nama],
              ["No. RM", data.no_rm],
              ["NIK", data.nik ?? data.nik_sementara ?? (data.jenis_identitas_lain ? `${data.jenis_identitas_lain} (WNA)` : "Tanpa identitas")],
              ["Jenis kelamin", data.jenis_kelamin === "P" ? "Perempuan" : "Laki-laki"],
              ["Tempat, tgl lahir", `${data.tempat_lahir ?? "-"}, ${tanggal(data.tanggal_lahir)}`],
              ["Alamat", data.alamat ?? "-"],
            ]}
          />
          <p className="font-bold">Bagian Satu — Informasi kematian</p>
          <table className="w-full border-collapse">
            <tbody>
              <tr><td className={`${td} w-56`}>Tanggal & jam meninggal</td><td className={td}>{tanggalJam(data.waktu_meninggal)}</td></tr>
              <tr><td className={td}>Tempat meninggal</td><td className={td}>{o?.tempat_meninggal[data.tempat_meninggal] ?? data.tempat_meninggal}{data.tempat_alamat ? ` — ${data.tempat_alamat}` : ""}</td></tr>
              <tr><td className={td}>Meninggal saat tiba (DoA)</td><td className={td}>{Number(data.doa) ? `Ya — pemeriksa jenazah: ${data.pemeriksa_nama ?? "-"}` : "Tidak"}</td></tr>
              <tr><td className={td}>Cara mati</td><td className={td}>{o?.cara_kematian[data.cara_kematian] ?? data.cara_kematian}{data.cara_kematian_lain ? ` — ${data.cara_kematian_lain}` : ""}</td></tr>
              {data.eksternal && (
                <tr>
                  <td className={td}>Penyebab eksternal</td>
                  <td className={td}>
                    {data.eksternal.tanggal ? tanggalJam(data.eksternal.tanggal) : "-"} · {data.eksternal.tempat ? o?.tempat_kejadian[data.eksternal.tempat] ?? data.eksternal.tempat : "-"}
                    {data.eksternal.tempat_lain ? ` (${data.eksternal.tempat_lain})` : ""} — {data.eksternal.deskripsi ?? "-"}
                  </td>
                </tr>
              )}
              {data.janin && (
                <tr>
                  <td className={td}>Kematian janin/bayi</td>
                  <td className={td}>
                    Kembar: {yt(data.janin.kembar)} · Lahir mati: {yt(data.janin.lahir_mati)} · Berat lahir: {data.janin.berat_lahir ?? "-"} g · Usia kehamilan: {data.janin.usia_kehamilan ?? "-"} mgg · Usia ibu: {data.janin.usia_ibu ?? "-"} th
                    {data.janin.lama_hidup_jam != null ? ` · Bertahan hidup ${data.janin.lama_hidup_jam} jam` : ""} · Kondisi ibu: {data.janin.kondisi_ibu ? o?.kondisi_ibu[data.janin.kondisi_ibu] ?? data.janin.kondisi_ibu : "-"}
                    {data.janin.kondisi_ibu_lain ? ` (${data.janin.kondisi_ibu_lain})` : ""}
                  </td>
                </tr>
              )}
              {data.perempuan && (
                <tr>
                  <td className={td}>Kematian perempuan</td>
                  <td className={td}>
                    Hamil 1 tahun terakhir: {yt(data.perempuan.hamil_1th)}
                    {data.perempuan.hamil_1th === "YA" && ` · ${data.perempuan.kondisi ? o?.kondisi_hamil[data.perempuan.kondisi] ?? data.perempuan.kondisi : "-"} · Kehamilan berkontribusi: ${yt(data.perempuan.berkontribusi)}`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="font-bold">Bagian Dua — Data medis penyebab kematian</p>
          <table className="w-full border-collapse">
            <thead>
              <tr className="bg-black/5">
                <th className={`${td} w-48 text-left`}>I. Rangkaian kejadian</th>
                <th className={`${td} text-left`}>Penyakit / kondisi</th>
                <th className={`${td} w-24 text-left`}>ICD-10</th>
                <th className={`${td} w-36 text-left`}>Interval</th>
              </tr>
            </thead>
            <tbody>
              {I.map((p, i) => (
                <tr key={i}>
                  <td className={td}>{LABEL_BARIS[["a", "b", "c", "d"][i]]}</td>
                  <td className={td}>{p?.teks ?? ""}</td>
                  <td className={td}>{p?.icd10_kode ?? ""}{p?.verifikasi_kode && p.verifikasi_kode !== p.icd10_kode ? ` → ${p.verifikasi_kode}` : ""}</td>
                  <td className={td}>{p ? interval(p) : ""}</td>
                </tr>
              ))}
              <tr>
                <td className={td}>II. Kondisi lain yang berkontribusi</td>
                <td className={td}>{II.map((p) => p.teks).join("; ") || "-"}</td>
                <td className={td}>{II.map((p) => p.icd10_kode).filter(Boolean).join("; ")}</td>
                <td className={td}>{II.map((p) => interval(p)).join("; ")}</td>
              </tr>
            </tbody>
          </table>
          <p className="text-[8.5pt] text-black/70">Baris (a) penyebab langsung; baris terbawah yang diisi adalah penyebab dasar kematian. Interval baris a = awal penyakit sampai meninggal; b–d = sampai terjadinya kondisi di atasnya.</p>
          <table className="w-full border-collapse">
            <tbody>
              <tr><td className={`${td} w-56`}>Operasi 4 minggu sebelum meninggal</td><td className={td}>{yt(data.lain?.operasi)}{data.lain?.operasi === "YA" ? ` — ${tanggal(data.lain.tanggal_operasi)}: ${data.lain.alasan_operasi ?? ""}` : ""}</td></tr>
              <tr>
                <td className={td}>Dasar diagnosis</td>
                <td className={td}>
                  {[dasar?.rekam_medis && "Rekam medis", dasar?.pemeriksaan_luar && "Pemeriksaan luar", dasar?.autopsi_forensik && "Autopsi forensik", dasar?.autopsi_klinis && "Autopsi klinis", dasar?.lainnya].filter(Boolean).join(", ") || "-"}
                  {(dasar?.autopsi_forensik || dasar?.autopsi_klinis) && ` · Hasil autopsi digunakan: ${yt(data.lain.autopsi_digunakan)}`}
                </td>
              </tr>
            </tbody>
          </table>
          <div className="ml-auto mt-6 w-72">
            <TtdKolom role="Dokter yang menerangkan" name={data.dokter_nama} sip={data.no_sip} date={String(data.tanggal ?? data.created_at).slice(0, 10)} />
          </div>
        </div>
      )}
    </PrintDocument>
  );
}
