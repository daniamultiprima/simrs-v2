"use client";

/**
 * CETAK LAPORAN MINGGUAN SKDR (W2) — arsip RS / lampiran ke Dinas Kesehatan bila
 * pengiriman elektronik belum tersedia.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { angka, tanggal } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { STATUS_SKDR, type LaporanSkdr } from "./api";

export function CetakSkdr({ id }: { id: number }) {
  const { data: lap, isLoading, error } = useQuery({ queryKey: ["surveilans", "skdr-cetak", id], queryFn: () => api.get<LaporanSkdr>(`/surveilans/skdr/id/${id}`) });
  const { data: settings } = useAllSettings();
  const kota = settings?.dokumen.kota_ttd || settings?.rumah_sakit.kota;
  return (
    <PrintDocument
      title="LAPORAN MINGGUAN KEWASPADAAN DINI (W2) — SKDR"
      // Status bukan nomor dokumen (dulu tercetak "Nomor: Status: ...") → digabung di subjudul.
      subtitle={lap ? `Minggu epidemiologi ${lap.minggu} tahun ${lap.tahun} · ${tanggal(lap.tanggal_awal)} s.d. ${tanggal(lap.tanggal_akhir)} · Status: ${STATUS_SKDR[lap.status].label}` : undefined}
      loading={isLoading}
      error={error ? errorMessage(error) : null}
    >
      {lap && (
        <>
          <p className="mb-2 text-[10pt]">
            Unit pelapor: <b>{settings?.rumah_sakit.nama}</b> {settings?.rumah_sakit.kode_rs ? `(kode RS ${settings.rumah_sakit.kode_rs})` : ""} · Total kunjungan minggu ini: <b>{angka(lap.total_kunjungan)}</b>
          </p>
          <table className="w-full border-collapse text-[10pt]">
            <thead>
              <tr>
                <th className="border border-black/60 px-2 py-1 text-left">Kode</th>
                <th className="border border-black/60 px-2 py-1 text-left">Penyakit / sindrom</th>
                <th className="border border-black/60 px-2 py-1 text-right">Jumlah kasus</th>
              </tr>
            </thead>
            <tbody>
              {lap.penyakit
                .filter((p) => p.aktif)
                .map((p) => (
                  <tr key={p.kode}>
                    <td className="border border-black/60 px-2 py-0.5 font-semibold">{p.kode}</td>
                    <td className="border border-black/60 px-2 py-0.5">{p.nama}</td>
                    <td className="border border-black/60 px-2 py-0.5 text-right">{lap.data[p.kode]?.kasus ?? 0}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          <p className="mt-2 text-[9pt] italic">Angka = kasus baru per kunjungan berdasarkan diagnosis ICD-10 (dihitung otomatis SIMRS, ditinjau petugas surveilans).</p>
          <Signature role="Petugas Surveilans" name={lap.difinalkan_nama ?? null} date={lap.difinalkan_at ?? null} city={kota} />
        </>
      )}
    </PrintDocument>
  );
}
