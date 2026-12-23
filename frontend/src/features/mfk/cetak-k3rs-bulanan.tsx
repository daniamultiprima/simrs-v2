"use client";

/** CETAK FORMULIR 1 — LAPORAN BULANAN K3RS (Permenkes 66/2016 Ps. 23). */
import type { ReactNode } from "react";
import { api, errorMessage } from "@/lib/api";
import { useQuery } from "@tanstack/react-query";
import { angka } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";

type Lap = {
  periode: string;
  otomatis: { sdm_tetap: number; sdm_tidak_tetap: number; pak_sdm: number; pak_terbanyak: { nama: string; jumlah: number }[]; kecelakaan_lingkungan_rs: number; kak_sdm: number; kak_terbanyak: { nama: string; jumlah: number }[] };
  isian: { sdm_sakit: number | null; kasus_penyakit_umum: number | null; penyakit_umum_terbanyak: { nama: string; jumlah: number }[]; sdm_absen_sakit: number | null; hari_absen_sakit: number | null; catatan: string | null } | null;
};
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const td = "border border-black/50 px-2 py-1 align-top";
const n = (v: number | null | undefined) => (v == null ? "……" : angka(v));
const lima = (xs: { nama: string; jumlah: number }[] = []) => [0, 1, 2, 3, 4].map((i) => xs[i] ?? null);

export function CetakK3rsBulanan({ periode }: { periode: string }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["mfk-k3", "cetak", periode], queryFn: () => api.get<Lap>("/mfk/k3/laporan-bulanan", { periode }), enabled: /^\d{4}-\d{2}$/.test(periode) });
  const { data: s } = useAllSettings();
  const [th, bl] = periode.split("-").map(Number);
  const o = data?.otomatis;
  const isi = data?.isian;
  const baris: [string, string, ReactNode][] = o
    ? [
        ["1", "Jumlah SDM RS — karyawan tetap / tidak tetap (kontrak, outsourcing)", `${n(o.sdm_tetap)} / ${n(o.sdm_tidak_tetap)}`],
        ["2", "Jumlah SDM RS yang sakit (pelayanan kesehatan kerja)", n(isi?.sdm_sakit)],
        ["3", "Jumlah kasus penyakit umum pada SDM RS", n(isi?.kasus_penyakit_umum)],
        ["4", "Lima kasus penyakit umum terbanyak pada SDM RS", <ol key="4" className="list-decimal pl-4">{lima(isi?.penyakit_umum_terbanyak).map((x, i) => <li key={i}>{x ? `${x.nama} — ${x.jumlah}` : "……"}</li>)}</ol>],
        ["5", "Jumlah kasus penyakit akibat kerja pada SDM RS", n(o.pak_sdm)],
        ["6", "Lima kasus penyakit akibat kerja terbanyak pada SDM RS", <ol key="6" className="list-decimal pl-4">{lima(o.pak_terbanyak).map((x, i) => <li key={i}>{x ? `${x.nama} — ${x.jumlah}` : "……"}</li>)}</ol>],
        ["7", "Jumlah kasus kecelakaan di lingkungan RS", n(o.kecelakaan_lingkungan_rs)],
        ["8", "Jumlah kasus kecelakaan akibat kerja pada SDM RS", n(o.kak_sdm)],
        ["9", "Lima kasus kecelakaan akibat kerja terbanyak pada SDM RS", <ol key="9" className="list-decimal pl-4">{lima(o.kak_terbanyak).map((x, i) => <li key={i}>{x ? `${x.nama} — ${x.jumlah}` : "……"}</li>)}</ol>],
        ["10", "Jumlah SDM RS yang absen karena sakit", n(isi?.sdm_absen_sakit)],
        ["11", "Jumlah hari absen karena sakit pada SDM RS", n(isi?.hari_absen_sakit)],
      ]
    : [];
  return (
    <PrintDocument title="FORMULIR LAPORAN BULANAN KESELAMATAN DAN KESEHATAN KERJA RUMAH SAKIT (K3RS)" subtitle={`Bulan pelaporan: ${BULAN[(bl || 1) - 1]} ${th || ""}`} loading={isLoading} error={error ? errorMessage(error) : null}>
      {o && (
        <>
          <table className="mb-3 text-[10pt]">
            <tbody>
              {[["Nama Rumah Sakit", s?.rumah_sakit.nama], ["Alamat", s?.rumah_sakit.alamat], ["Kabupaten/Kota", s?.rumah_sakit.kota]].map(([k, v]) => (
                <tr key={k}><td className="w-44 pr-2">{k}</td><td>: {v ?? "……"}</td></tr>
              ))}
            </tbody>
          </table>
          <table className="w-full border-collapse text-[10pt]">
            <thead><tr className="bg-black/5">{["No.", "Uraian", "Jumlah"].map((h) => <th key={h} className={`${td} text-left`}>{h}</th>)}</tr></thead>
            <tbody>
              {baris.map(([no, u, v]) => (
                <tr key={no}><td className={`${td} w-10`}>{no}</td><td className={td}>{u}</td><td className={`${td} w-48`}>{v}</td></tr>
              ))}
            </tbody>
          </table>
          {isi?.catatan && <p className="mt-2 text-[10pt]">Catatan: {isi.catatan}</p>}
          <div className="avoid-break mt-6 grid grid-cols-2">
            <TtdKolom role="Direktur Rumah Sakit" />
            <TtdKolom role="Ketua Komite/Kepala Instalasi K3RS" date={null} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
