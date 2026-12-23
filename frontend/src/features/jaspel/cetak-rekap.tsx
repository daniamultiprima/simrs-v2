"use client";

/**
 * CETAK REKAP DISTRIBUSI JASA PELAYANAN — /cetak/jasa-pelayanan/[id] (id = periode gaji).
 * Hanya distribusi yang sudah DITETAPKAN. Rahasia: izin jaspel.lihat dicek di server.
 * Format dokumen: kode `rekap-jasa-pelayanan` (backend/src/config/dokumen/46-jasa-pelayanan.js).
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah, tanggalJam } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { NAMA_BULAN } from "../sdm/labels";
import type { PeriodeJaspel } from "./api";

export function CetakRekapJaspel({ periodeId }: { periodeId: number }) {
  const settings = useAllSettings();
  const { data, isLoading, error } = useQuery({ queryKey: ["jaspel-cetak", periodeId], queryFn: () => api.get<PeriodeJaspel>(`/jaspel/periode/${periodeId}`) });
  const d = data?.distribusi;
  const nama = data ? `${NAMA_BULAN[data.periode.bulan - 1]} ${data.periode.tahun}` : "";
  const galat = error ? errorMessage(error) : data && !d ? "Distribusi jasa pelayanan periode ini belum ditetapkan" : null;
  return (
    <PrintDocument title="REKAP DISTRIBUSI JASA PELAYANAN" subtitle={nama ? `Gaji ${nama}` : undefined} loading={isLoading} error={galat} width="210mm">
      {d && (
        <div className="text-[9.5pt]">
          <table className="mb-3 w-full">
            <tbody>
              <tr><td className="w-44">Bulan layanan</td><td className="w-3">:</td><td>{d.bulan_layanan}</td><td className="w-36">Jumlah tindakan</td><td className="w-3">:</td><td className="text-right tabular">{angka(d.jumlah_tindakan)}</td></tr>
              <tr><td>Sumber pool</td><td>:</td><td>{d.sumber_pool === "DIBAYAR" ? "Tagihan lunas" : "Ditagih"} · {angka(d.persen_dibagi, 2)}% dibagikan</td><td>Jasa pelayanan tarif</td><td>:</td><td className="text-right tabular">{rupiah(d.total_jasa)}</td></tr>
              <tr><td>Ditetapkan</td><td>:</td><td>{tanggalJam(d.ditetapkan_at)} · {d.ditetapkan_nama ?? "-"}</td><td>Pool dibagikan</td><td>:</td><td className="text-right tabular">{rupiah(d.total_pool)}</td></tr>
            </tbody>
          </table>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-y border-black/60 text-left">
                <th className="py-1 pr-1">No</th><th className="py-1">Pegawai</th><th className="py-1">Unit</th>
                <th className="py-1 text-right">Poin</th><th className="py-1 text-right">Langsung</th><th className="py-1 text-right">Tim</th><th className="py-1 text-right">Kebersamaan</th><th className="py-1 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {d.hasil.map((h, i) => (
                <tr key={h.pegawai_id} className="border-b border-black/15 align-top">
                  <td className="py-0.5 pr-1">{i + 1}</td>
                  <td className="py-0.5">{h.nama}<div className="text-[8pt] text-black/60">{h.nip}</div></td>
                  <td className="py-0.5">{h.unit_nama ?? "-"}</td>
                  <td className="py-0.5 text-right tabular">{angka(h.poin, 2)}</td>
                  <td className="py-0.5 text-right tabular">{rupiah(h.langsung)}</td>
                  <td className="py-0.5 text-right tabular">{rupiah(h.tim)}</td>
                  <td className="py-0.5 text-right tabular">{rupiah(h.kebersamaan)}</td>
                  <td className="py-0.5 text-right tabular font-semibold">{rupiah(h.total)}</td>
                </tr>
              ))}
              <tr className="border-t border-black/60 font-bold">
                <td colSpan={7} className="py-1">Total tersalur ke slip gaji</td>
                <td className="py-1 text-right tabular">{rupiah(d.total_tersalur)}</td>
              </tr>
              {d.tidak_tersalur.map((t, i) => (
                <tr key={`t${i}`} className="text-black/70">
                  <td colSpan={7} className="py-0.5">Tidak tersalur — {t.nama}: {t.alasan}</td>
                  <td className="py-0.5 text-right tabular">{rupiah(t.nominal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Signature role="Kepala Bagian SDM" city={settings.data?.dokumen.kota_ttd} />
          <p className="mt-2 text-[7.5pt] text-black/60">Dokumen rahasia — dasar komponen Jasa pelayanan pada slip gaji {nama}.</p>
        </div>
      )}
    </PrintDocument>
  );
}
