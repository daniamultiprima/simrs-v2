"use client";

/**
 * SURAT TUGAS & SPJ AMBULANS — dicetak saat penugasan (kolom perjalanan boleh diisi tangan)
 * atau setelah selesai (terisi otomatis: waktu, odometer, BBM, biaya).
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { angka, jenisKelamin, rupiah, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";
import { LABEL_JENIS_ARMADA, LABEL_JENIS_ORDER, type Order } from "./api";
import { formatTelepon } from "@/lib/standar";

const isi = (v: string | number | null | undefined, kosong = "……………") => (v == null || v === "" ? kosong : String(v));

const PERAN_KRU: Record<string, string> = { SOPIR: "Pengemudi", PERAWAT: "Perawat", BIDAN: "Bidan", DOKTER: "Dokter", LAINNYA: "Lainnya" };

export function CetakTugasAmbulans({ id }: { id: number }) {
  const { data: o, isLoading, error } = useQuery({ queryKey: ["ambulans", "cetak", id], queryFn: () => api.get<Order>(`/ambulans/order/${id}`) });
  const sopir = o?.kru?.find((k) => k.peran === "SOPIR");
  return (
    <PrintDocument title="SURAT TUGAS AMBULANS" nomor={o?.no_order} loading={isLoading} error={error ? errorMessage(error) : null}>
      {o && (
        <>
          <p className="mb-3">Dengan ini menugaskan kru berikut untuk melaksanakan pelayanan ambulans:</p>
          <table className="mb-4 w-full border-collapse text-[10pt]">
            <thead>
              <tr className="bg-black/5">
                {["No", "Nama", "Tugas", "Kontak"].map((h) => (
                  <th key={h} className="border border-black/50 px-2 py-1 text-left">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {o.kru?.map((k, i) => (
                <tr key={k.kru_id}>
                  <td className="border border-black/50 px-2 py-1">{i + 1}</td>
                  {/* nakes_nama bisa string kosong (kru non-nakes, mis. sopir) → jatuh ke nama kru. */}
                  <td className="border border-black/50 px-2 py-1">{k.nakes_nama || k.nama || "-"}</td>
                  <td className="border border-black/50 px-2 py-1">{PERAN_KRU[k.peran] ?? k.peran}</td>
                  <td className="border border-black/50 px-2 py-1">{k.no_hp ? formatTelepon(k.no_hp) || k.no_hp : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <PatientBox
            rows={[
              ["Jenis layanan", `${LABEL_JENIS_ORDER[o.jenis]}${o.prioritas === "GAWAT_DARURAT" ? " (GAWAT DARURAT)" : ""}`],
              ["Kendaraan", o.no_polisi ? `${o.no_polisi} — ${o.armada_nama} (${o.armada_jenis ? LABEL_JENIS_ARMADA[o.armada_jenis] : ""})` : "-"],
              ["Penumpang", o.pasien_nama ? `${o.pasien_nama} / RM ${o.no_rm}` : o.nama_penumpang],
              ["JK / umur", o.pasien_nama ? `${jenisKelamin(o.jenis_kelamin)} / ${umur(o.tanggal_lahir)}` : "-"],
              ["Alamat jemput", o.alamat_jemput],
              ["Tujuan", [o.tujuan_faskes, o.alamat_tujuan].filter(Boolean).join(" — ")],
              ["Diminta", tanggalJam(o.waktu_diminta)],
              ["Pemohon", [o.pemohon_nama, o.pemohon_unit_nama].filter(Boolean).join(" / ") || "-"],
            ]}
          />
          {o.catatan && <p className="mb-3 text-[10pt]">Catatan: {o.catatan}</p>}

          <p className="mb-1 font-bold">SURAT PERTANGGUNGJAWABAN (SPJ) PERJALANAN</p>
          <table className="w-full border-collapse text-[10pt]">
            <tbody>
              {[
                ["Waktu berangkat", o.berangkat_at ? tanggalJam(o.berangkat_at) : isi(null)],
                ["Waktu tiba di tujuan", o.tiba_at ? tanggalJam(o.tiba_at) : isi(null)],
                ["Waktu kembali", o.kembali_at ? tanggalJam(o.kembali_at) : isi(null)],
                ["Odometer awal / akhir (km)", `${o.km_awal != null ? angka(o.km_awal) : isi(null)} / ${o.km_akhir != null ? angka(o.km_akhir) : isi(null)}`],
                ["Jarak tempuh (km)", o.km_tagih != null ? angka(o.km_tagih, 1) : isi(null)],
                ["BBM (liter) / biaya", `${o.bbm_liter != null ? angka(o.bbm_liter, 2) : isi(null)} / ${o.bbm_biaya != null ? rupiah(o.bbm_biaya) : isi(null)}`],
                ["Biaya layanan", o.total_tarif != null ? rupiah(o.total_tarif) : isi(null)],
              ].map(([k, v]) => (
                <tr key={k}>
                  <td className="w-64 border border-black/50 px-2 py-1">{k}</td>
                  <td className="border border-black/50 px-2 py-1">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* Tiga tanda tangan berdampingan, kota/tanggal sekali (kolom kanan), satu blok tak terbelah. */}
          <div className="avoid-break mt-6 grid grid-cols-3 [break-before:avoid]">
            <TtdKolom role="Pengemudi" name={sopir?.nama} />
            <TtdKolom role="Penerima / keluarga di tujuan" />
            <TtdKolom role="Petugas pemberi tugas" name={o.dibuat_oleh} date={o.ditugaskan_at} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
