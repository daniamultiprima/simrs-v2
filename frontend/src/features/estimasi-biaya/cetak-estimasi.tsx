"use client";

/**
 * CETAK ESTIMASI BIAYA PELAYANAN + lembar persetujuan pasien/wali.
 * Data dari snapshot saat diterbitkan (tarif dapat berubah setelahnya). Draf tidak dicetak
 * sebagai dokumen resmi (diberi tanda air "DRAF"); estimasi batal diberi tanda air "BATAL".
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import { Watermark } from "@/components/print/format-dokumen";
import { rentang } from "./hasil-view";
import { HUBUNGAN, LABEL_JENIS, LABEL_MODE, LABEL_SUMBER, STATUS_JAMINAN, type Estimasi } from "./api";

export function CetakEstimasi({ id }: { id: number }) {
  const { data: e, isLoading, error } = useQuery({ queryKey: ["estimasi-biaya", "cetak", id], queryFn: () => api.get<Estimasi>(`/estimasi-biaya/${id}`, { cetak: 1 }) });
  const tak = (e?.items ?? []).filter((i) => i.status_jaminan === "TIDAK_DITANGGUNG" || i.status_jaminan === "SEBAGIAN" || i.status_jaminan === "BELUM_DIPASTIKAN");
  return (
    <PrintDocument title="ESTIMASI BIAYA PELAYANAN" subtitle={e ? LABEL_JENIS[e.jenis_layanan] : undefined} nomor={e?.no_estimasi} loading={isLoading} error={error ? errorMessage(error) : null}>
      {e && (
        <div className="relative space-y-3 text-[10pt]">
          {(e.status === "DRAF" || e.status === "BATAL") && <Watermark teks={e.status} />}
          <PatientBox
            rows={[
              ["Nama pasien", `${e.pasien_nama} (${jenisKelamin(e.jenis_kelamin)})`],
              ["No. RM", e.no_rm],
              ["Tgl. lahir / umur", `${tanggal(e.tanggal_lahir)} / ${umur(e.tanggal_lahir)}`],
              ["Penjamin", e.penjamin_nama],
              ["Kelas / lama rawat", `${e.kelas_nama ?? "-"} / ${e.los_min ? (e.los_min === e.los_maks ? `${e.los_min} hari` : `${e.los_min}–${e.los_maks} hari`) : "-"}`],
              ["Rencana tanggal", tanggal(e.tanggal_rencana)],
              ["DPJP / operator", e.dokter_nama ?? "-"],
              ["Diagnosis kerja", e.diagnosa_kerja ?? "-"],
              ["Rencana tindakan", e.rencana_tindakan ?? "-"],
            ]}
          />

          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="border-y border-black text-left">
                <th className="py-1 pr-2">No</th>
                <th className="py-1 pr-2">Uraian</th>
                <th className="py-1 pr-2">Kategori</th>
                <th className="py-1 pr-2 text-right">Jumlah</th>
                <th className="py-1 pr-2 text-right">Perkiraan biaya</th>
                <th className="py-1">Jaminan</th>
              </tr>
            </thead>
            <tbody>
              {e.items.map((it, i) => (
                <tr key={it.id ?? i} className="border-b border-gray-300 align-top">
                  <td className="py-0.5 pr-2">{i + 1}</td>
                  <td className="py-0.5 pr-2">{it.deskripsi}</td>
                  <td className="py-0.5 pr-2">{LABEL_SUMBER[it.sumber]}</td>
                  <td className="tabular py-0.5 pr-2 text-right">{it.qty_min === it.qty_maks ? it.qty_min : `${it.qty_min}–${it.qty_maks}`}</td>
                  <td className="tabular py-0.5 pr-2 text-right">{rentang(it.subtotal_min, it.subtotal_maks)}</td>
                  <td className="py-0.5">{STATUS_JAMINAN[it.status_jaminan]?.label}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <table className="avoid-break ml-auto w-[95mm] text-[10pt]">
            <tbody>
              <tr>
                <td className="py-0.5">Perkiraan total biaya</td>
                <td className="tabular py-0.5 text-right font-semibold">{rentang(e.total_min, e.total_maks)}</td>
              </tr>
              {(e.diskon_maks > 0 || e.diskon_min > 0) && (
                <tr>
                  <td className="py-0.5">Diskon penjamin</td>
                  <td className="tabular py-0.5 text-right">{rentang(e.diskon_min, e.diskon_maks)}</td>
                </tr>
              )}
              <tr>
                <td className="py-0.5">{e.hasil.mode === "JKN" ? "Dijamin JKN (tarif RS)" : "Ditanggung penjamin"}</td>
                <td className="tabular py-0.5 text-right">{rentang(e.ditanggung_min, e.ditanggung_maks)}</td>
              </tr>
              <tr className="border-t border-black">
                <td className="py-1 font-bold">Perkiraan dibayar pasien</td>
                <td className="tabular py-1 text-right font-bold">{rentang(e.pasien_min, e.pasien_maks)}</td>
              </tr>
            </tbody>
          </table>

          <div className="avoid-break space-y-1 text-[8.5pt] leading-snug">
            <p>
              <b>Dasar jaminan:</b> {LABEL_MODE[e.hasil.mode]}
              {e.hasil.kontrak ? ` — kontrak ${e.hasil.kontrak.no_kontrak}` : ""}.
            </p>
            {tak.length > 0 && (
              <p>
                <b>Tidak/belum ditanggung penjamin:</b> {tak.map((i) => i.deskripsi).join("; ")}.
              </p>
            )}
            {/* Catatan internal petugas ("tarif belum diatur — perbarui master tarif") tidak dicetak untuk pasien. */}
            {(e.hasil.peringatan ?? []).filter((p) => !/belum diatur/i.test(p)).map((p) => (
              <p key={p}>• {p}</p>
            ))}
            <p>
              • Estimasi ini adalah PERKIRAAN berdasarkan tarif & ketentuan penjamin yang berlaku pada {tanggal(e.hasil.tanggal_hitung)}, bukan tagihan.
              Biaya sebenarnya dapat berbeda sesuai kondisi klinis, lama rawat, tindakan, obat & bahan yang benar-benar diberikan.
            </p>
            <p>• Berlaku sampai {tanggal(e.berlaku_sampai)}. Pertanyaan tentang biaya dapat disampaikan ke kasir / petugas admisi.</p>
            {e.catatan && <p>• Catatan: {e.catatan}</p>}
          </div>

          <div className="avoid-break mt-2 rounded border border-black p-2 text-[9pt]">
            <p className="font-bold">PERNYATAAN</p>
            <p>
              Saya telah menerima penjelasan dan salinan estimasi biaya pelayanan di atas, memahami bahwa angka tersebut merupakan perkiraan,
              serta bersedia membayar bagian biaya yang tidak ditanggung penjamin.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-8 text-center">
              <div>
                <p>Pasien / Wali{e.persetujuan_hubungan ? ` (${HUBUNGAN[e.persetujuan_hubungan] ?? ""})` : ""}</p>
                <div className="h-16" />
                <p className="border-t border-black pt-1">{e.persetujuan_nama ?? "(nama jelas)"}</p>
              </div>
              <div>
                <p>Petugas</p>
                <div className="h-16" />
                <p className="border-t border-black pt-1">{e.diterbitkan_oleh ?? e.dibuat_oleh ?? "(nama jelas)"}</p>
              </div>
            </div>
            {e.persetujuan_at && <p className="mt-1 text-[8pt]">Persetujuan dicatat {tanggalJam(e.persetujuan_at)}.</p>}
          </div>
        </div>
      )}
    </PrintDocument>
  );
}
