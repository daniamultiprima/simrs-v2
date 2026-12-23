"use client";

/**
 * CETAK RINGKASAN PENJAMINAN TPA — identitas, GL/LOG awal, tambahan, LOG final, klaim, angka tagihan berjalan
 * (tanggungan penjamin vs bagian pasien dari kontrak). Kasus batal diberi tanda air "BATAL".
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { rupiah, tanggalJam } from "@/lib/format";
import { PatientBox, PrintDocument, Signature } from "@/components/print/print-layout";
import { Watermark } from "@/components/print/format-dokumen";
import { LABEL_JENIS_TRX, STATUS_KASUS, STATUS_TRANSAKSI, SUMBER_ANGKA, type Kasus } from "./api";

export function CetakKasusTpa({ id }: { id: number }) {
  const { data: k, isLoading, error } = useQuery({ queryKey: ["tpa", "cetak", id], queryFn: () => api.get<Kasus>(`/tpa/kasus/${id}`) });
  const a = k?.angka?.tagihan;
  return (
    <PrintDocument title="RINGKASAN PENJAMINAN TPA / ASURANSI" subtitle={k ? `${k.tpa_nama} · ${k.penjamin_nama}` : undefined} nomor={k?.no_kasus} loading={isLoading} error={error ? errorMessage(error) : null}>
      {k && (
        <div className="relative space-y-3 text-[10pt]">
          {k.status === "BATAL" && <Watermark teks="BATAL" />}
          <PatientBox
            rows={[
              ["Nama pasien", k.rahasia ? "PASIEN RAHASIA" : k.pasien_nama],
              ["No. RM / registrasi", `${k.no_rm} / ${k.no_registrasi}`],
              ["Layanan / ruang", `${k.jenis_layanan} · ${k.unit_nama}`],
              ["No. peserta / polis", k.no_peserta],
              ["Status", STATUS_KASUS[k.status]?.label ?? k.status],
              ["GL / LOG awal", Number(k.nilai_gl) ? `${rupiah(k.nilai_gl)}${k.ref_gl_tpa ? ` (No. ${k.ref_gl_tpa})` : ""}` : "-"],
              ["LOG final", k.nilai_final != null ? `${rupiah(k.nilai_final)}${k.ref_final_tpa ? ` (No. ${k.ref_final_tpa})` : ""}` : "-"],
              ["Klaim", k.nilai_klaim != null ? `${rupiah(k.nilai_klaim)}${k.ref_klaim_tpa ? ` (No. ${k.ref_klaim_tpa})` : ""}` : "-"],
            ]}
          />
          {a && (
            <table className="avoid-break ml-auto w-[100mm] text-[10pt]">
              <tbody>
                <tr><td className="py-0.5">Total tagihan</td><td className="tabular py-0.5 text-right">{rupiah(a.total)}</td></tr>
                <tr><td className="py-0.5">Diskon kontrak</td><td className="tabular py-0.5 text-right">{rupiah(a.diskon)}</td></tr>
                <tr><td className="py-0.5">Ditanggung penjamin</td><td className="tabular py-0.5 text-right">{rupiah(a.tanggungan)}</td></tr>
                {a.risk_sharing > 0 && <tr><td className="py-0.5">Termasuk risk sharing peserta (POJK 36/2025)</td><td className="tabular py-0.5 text-right">{rupiah(a.risk_sharing)}</td></tr>}
                <tr className="border-t border-black"><td className="py-1 font-bold">Bagian pasien</td><td className="tabular py-1 text-right font-bold">{rupiah(a.bagian_pasien)}</td></tr>
              </tbody>
            </table>
          )}
          {a && <p className="text-[8.5pt]">Dasar angka: {SUMBER_ANGKA[a.sumber] ?? a.sumber}{a.no_tagihan ? ` — tagihan ${a.no_tagihan} (${a.status_tagihan})` : ""}.</p>}
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="border-y border-black text-left">
                <th className="py-1 pr-2">Waktu</th>
                <th className="py-1 pr-2">Pengajuan</th>
                <th className="py-1 pr-2">Ref. SIMRS / TPA</th>
                <th className="py-1 pr-2 text-right">Diajukan</th>
                <th className="py-1 pr-2 text-right">Disetujui</th>
                <th className="py-1">Status</th>
              </tr>
            </thead>
            <tbody>
              {(k.transaksi ?? []).slice().reverse().map((t) => (
                <tr key={t.id} className="border-b border-gray-300 align-top">
                  <td className="py-0.5 pr-2">{tanggalJam(t.diajukan_at)}</td>
                  <td className="py-0.5 pr-2">{LABEL_JENIS_TRX[t.jenis]}</td>
                  <td className="py-0.5 pr-2">{t.ref_rs}{t.ref_tpa ? ` / ${t.ref_tpa}` : ""}</td>
                  <td className="tabular py-0.5 pr-2 text-right">{rupiah(t.nilai_diajukan)}</td>
                  <td className="tabular py-0.5 pr-2 text-right">{t.nilai_disetujui != null ? rupiah(t.nilai_disetujui) : "-"}</td>
                  <td className="py-0.5">{STATUS_TRANSAKSI[t.status]?.label ?? t.status}{t.pesan ? ` — ${t.pesan}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[8.5pt]">Biaya yang tidak ditanggung penjamin (di luar GL/LOG final, pengecualian polis, selisih kelas, risk sharing) menjadi tanggungan pasien sesuai ketentuan polis/kontrak.</p>
          <div className="avoid-break mt-4 grid grid-cols-2 gap-8 text-center">
            <Signature role="Petugas Admisi / Kasir" />
            <Signature role="Pasien / Keluarga" />
          </div>
        </div>
      )}
    </PrintDocument>
  );
}
