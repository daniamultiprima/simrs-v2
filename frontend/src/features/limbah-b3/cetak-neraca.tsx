"use client";

/**
 * CETAK NERACA LIMBAH B3 per periode (semester) — arsip RS & bahan input SPEED KLH/BPLH
 * (SE Dirjen Keslan HK.02.02/D/2266/2026).
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { angka, tanggal } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";
import type { Neraca } from "./api";

const kg = (n: number) => angka(n, 3);
const th = "border border-black/50 px-1.5 py-1 text-left";
const td = "border border-black/50 px-1.5 py-1";

export function CetakNeracaLimbah({ periode }: { periode: string }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["limbah-b3", "cetak-neraca", periode], queryFn: () => api.get<Neraca>("/limbah-b3/neraca", { periode }) });
  const { data: settings } = useAllSettings();
  return (
    <PrintDocument
      title="NERACA LIMBAH BAHAN BERBAHAYA DAN BERACUN (B3)"
      subtitle={data ? `${data.label} · ${tanggal(data.periode.dari)} s.d. ${tanggal(data.periode.sampai)} · satuan kilogram` : undefined}
      loading={isLoading}
      error={error ? errorMessage(error) : null}
    >
      {data && (
        <>
          <p className="mb-2 text-[9.5pt]">
            Penghasil: <b>{settings?.rumah_sakit.nama}</b> — rata-rata timbulan {kg(data.rata_harian_kg)} kg/hari. Disusun dari logbook timbulan, pengeluaran TPS & manifes elektronik (Festronik).
          </p>
          <table className="mb-4 w-full border-collapse text-[8.5pt]">
            <thead>
              <tr className="bg-black/5">
                {["Kode", "Jenis limbah", "Kat.", "Saldo awal", "Dihasilkan", "Diserahkan", "Diolah sendiri", "Dimanfaatkan", "Ditimbun", "Saldo akhir"].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.baris.map((r) => (
                <tr key={r.jenis_id}>
                  <td className={td}>{r.kode_limbah}</td>
                  <td className={td}>{r.nama}</td>
                  <td className={td}>{r.kategori_bahaya}</td>
                  {[r.saldo_awal, r.dihasilkan, r.diserahkan, r.diolah_sendiri, r.dimanfaatkan_sendiri, r.ditimbun_sendiri, r.saldo_akhir].map((n, i) => (
                    <td key={i} className={`${td} text-right`}>{kg(n)}</td>
                  ))}
                </tr>
              ))}
              <tr className="font-bold">
                <td className={td} colSpan={3}>JUMLAH</td>
                {[data.total.saldo_awal, data.total.dihasilkan, data.total.diserahkan, data.total.diolah_sendiri, data.total.dimanfaatkan_sendiri, data.total.ditimbun_sendiri, data.total.saldo_akhir].map((n, i) => (
                  <td key={i} className={`${td} text-right`}>{kg(n)}</td>
                ))}
              </tr>
            </tbody>
          </table>
          {data.penyerahan.length > 0 && (
            <>
              <p className="mb-1 font-bold">Penyerahan kepada pihak ketiga berizin</p>
              <table className="mb-4 w-full border-collapse text-[8.5pt]">
                <thead>
                  <tr className="bg-black/5">
                    {["Kode", "Pengangkut (izin)", "Penerima (izin)", "Manifes", "Berat (kg)"].map((h) => <th key={h} className={th}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.penyerahan.map((r, i) => (
                    <tr key={i}>
                      <td className={td}>{r.kode_limbah}</td>
                      <td className={td}>{r.pengangkut} ({r.izin_pengangkut})</td>
                      <td className={td}>{r.penerima} ({r.izin_penerima})</td>
                      <td className={`${td} text-right`}>{r.jumlah_manifest}</td>
                      <td className={`${td} text-right`}>{kg(r.berat_kg)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {data.manifest.length > 0 && (
            <>
              <p className="mb-1 font-bold">Daftar manifes</p>
              <table className="mb-4 w-full border-collapse text-[8.5pt]">
                <thead>
                  <tr className="bg-black/5">{["No. manifes", "Tanggal", "Kode limbah", "Pengangkut → penerima", "Status", "Berat (kg)"].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {data.manifest.map((m) => (
                    <tr key={m.id}>
                      <td className={td}>{m.no_manifest}</td>
                      <td className={td}>{tanggal(m.tanggal_angkut)}</td>
                      <td className={td}>{m.kode_limbah}</td>
                      <td className={td}>{m.pengangkut} → {m.penerima}</td>
                      <td className={td}>{m.status === "DITERIMA" ? "Diterima" : "Diangkut"}</td>
                      <td className={`${td} text-right`}>{kg(m.berat_kg)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <div className="avoid-break mt-6 grid grid-cols-2">
            <TtdKolom role="Penanggung jawab pengelolaan limbah B3" />
            <TtdKolom role="Direktur" date={null} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
