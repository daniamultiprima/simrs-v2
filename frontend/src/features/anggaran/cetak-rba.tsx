"use client";

/**
 * CETAK RBA / RKAP — /cetak/rba/[id]. Format dokumen `rba-anggaran` (backend config/dokumen/48-keuangan-blu.js).
 * Isi mengikuti Permendagri 79/2018 Ps. 59: ringkasan & rincian pendapatan/belanja/pembiayaan,
 * perkiraan harga (volume × harga satuan), ambang batas, perkiraan maju.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { angka, tanggal } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { rupiahAkt } from "@/features/akuntansi/components";
import type { Rba } from "./api";

const fmt = (n: number) => (n < 0 ? `(${rupiahAkt(-n)})` : rupiahAkt(n));

export function CetakRba({ id }: { id: number }) {
  const s = useAllSettings();
  const { data: d, isLoading, error } = useQuery({ queryKey: ["cetak-rba", id], queryFn: () => api.get<Rba>(`/anggaran/${id}/rba`) });
  const judul = d?.anggaran.jenis === "RKAP" ? "RENCANA KERJA DAN ANGGARAN" : "RENCANA BISNIS DAN ANGGARAN";
  return (
    <PrintDocument title={`${judul} TAHUN ${d?.anggaran.tahun ?? ""}`} subtitle={d ? `${d.bentuk.nama_satker || s.data?.rumah_sakit.nama || ""} · versi ${d.anggaran.versi} · ${d.anggaran.status}${d.anggaran.disetujui_at ? ` (disahkan ${tanggal(d.anggaran.disetujui_at)})` : ""}` : undefined} loading={isLoading} error={error ? errorMessage(error) : null} kode="rba-anggaran" width="210mm">
      {d && (
        <div className="text-[9pt]">
          <p className="mb-1 font-bold">A. RINGKASAN</p>
          <table className="mb-3 w-full"><tbody>
            <tr><td>Pendapatan</td><td className="text-right tabular">{fmt(d.ringkasan.pendapatan)}</td></tr>
            <tr><td>Belanja operasi</td><td className="text-right tabular">{fmt(d.ringkasan.belanja_operasi)}</td></tr>
            <tr><td>Belanja modal</td><td className="text-right tabular">{fmt(d.ringkasan.belanja_modal)}</td></tr>
            <tr className="border-t border-black/50 font-semibold"><td>Surplus/(defisit)</td><td className="text-right tabular">{fmt(d.ringkasan.surplus_defisit)}</td></tr>
            <tr><td>Pembiayaan</td><td className="text-right tabular">{fmt(d.ringkasan.pembiayaan)}</td></tr>
            {d.anggaran.ambang_batas_persen != null && <tr><td>Persentase ambang batas belanja</td><td className="text-right">{angka(d.anggaran.ambang_batas_persen, 2)}%</td></tr>}
          </tbody></table>
          <p className="mb-1 font-bold">B. RINCIAN</p>
          <table className="w-full border-collapse">
            <thead><tr className="border-y border-black/60 text-left"><th className="py-1">Kode / uraian</th><th className="text-right">Volume</th><th>Satuan</th><th className="text-right">Harga satuan</th><th className="text-right">Jumlah</th><th className="text-right">Perkiraan maju</th></tr></thead>
            <tbody>
              {d.kelompok.filter((k) => k.pos.length).flatMap((k) => [
                <tr key={k.kelompok} className="font-bold"><td colSpan={4} className="pt-2">{k.judul}</td><td className="text-right tabular">{fmt(k.total)}</td><td className="text-right tabular">{fmt(k.total_maju)}</td></tr>,
                ...k.pos.flatMap((p) => [
                  <tr key={`${k.kelompok}-${p.kode}`} className="font-semibold"><td colSpan={4} className="pl-2">{p.kode_resmi ? `${p.kode_resmi} ` : ""}{p.nama}</td><td className="text-right tabular">{fmt(p.jumlah)}</td><td className="text-right tabular">{fmt(p.prakiraan_maju)}</td></tr>,
                  ...p.rincian.map((r, i) => (
                    <tr key={`${k.kelompok}-${p.kode}-${i}`} className="border-b border-black/10">
                      <td className="pl-5">{r.akun_kode} {r.uraian || r.akun_nama}{r.unit_nama ? ` · ${r.unit_nama}` : ""}</td>
                      <td className="text-right tabular">{r.volume == null ? "" : angka(r.volume, 2)}</td><td>{r.satuan ?? ""}</td>
                      <td className="text-right tabular">{r.harga_satuan == null ? "" : fmt(r.harga_satuan)}</td>
                      <td className="text-right tabular">{fmt(r.jumlah)}</td><td className="text-right tabular">{r.prakiraan_maju == null ? "" : fmt(r.prakiraan_maju)}</td>
                    </tr>
                  )),
                ]),
              ])}
            </tbody>
          </table>
          {d.di_luar_rba.length > 0 && <p className="mt-2 text-[8pt] text-black/60">Tidak masuk RBA (beban non-kas, mis. penyusutan): {d.di_luar_rba.map((x) => `${x.akun_kode} ${fmt(x.jumlah)}`).join("; ")}.</p>}
          <div className="mt-6 grid grid-cols-2 gap-6">
            <Signature role="Pejabat Keuangan" name={d.bentuk.pejabat_keuangan_nama || undefined} nip={d.bentuk.pejabat_keuangan_nip || undefined} />
            <Signature role={d.bentuk.bentuk === "SWASTA" ? "Direktur" : `Pemimpin ${d.bentuk.bentuk}`} name={d.bentuk.pemimpin_nama || s.data?.rumah_sakit.direktur || undefined} nip={d.bentuk.pemimpin_nip || undefined} city={s.data?.dokumen.kota_ttd} />
          </div>
        </div>
      )}
    </PrintDocument>
  );
}
