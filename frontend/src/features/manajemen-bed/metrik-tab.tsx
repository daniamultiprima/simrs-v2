"use client";

/**
 * METRIK ALUR PASIEN — turnaround kebersihan bed (kotor → siap), waktu tunggu bed
 * (permintaan → masuk rawat inap), dan pemulangan (discharge before noon, order → keluar,
 * ketepatan estimasi pulang) untuk periode terpilih.
 */
import { useState } from "react";
import { BedDouble, Clock, Download, RefreshCw, Sparkles, Sun, Target, Timer } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { Card, CardHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { LABEL_SUMBER, durasiMenit, useMetrik, type Metrik } from "./api";

const persen = (v: number | null) => (v == null ? "-" : `${angka(v, 1)}%`);

export function MetrikTab() {
  const [p, setP] = useState(() => {
    const d = new Date();
    return { dari: toInputDate(new Date(d.getFullYear(), d.getMonth(), 1)), sampai: toInputDate(d) };
  });
  const valid = Boolean(p.dari && p.sampai && p.sampai >= p.dari);
  const { data, isLoading, error, refetch, isFetching } = useMetrik(p);

  const unduh = (m: Metrik) =>
    exportExcel({
      filename: `metrik-bed-${p.dari}-${p.sampai}`,
      sheets: [
        {
          name: "Ringkasan",
          title: "METRIK ALUR PASIEN RAWAT INAP",
          subtitle: `Periode ${tanggal(p.dari)} s.d. ${tanggal(p.sampai)}`,
          tanpaTotal: true,
          columns: [
            { header: "Indikator", key: "indikator", width: 46 },
            { header: "Nilai", key: "nilai", width: 18 },
            { header: "Keterangan", key: "ket", width: 40 },
          ],
          rows: [
            { indikator: "Kebersihan bed selesai", nilai: m.kebersihan.jumlah, ket: "tugas" },
            { indikator: "Turnaround kebersihan rata-rata (menit)", nilai: m.kebersihan.turnaround_rata, ket: "kotor → siap" },
            { indikator: "Turnaround kebersihan median (menit)", nilai: m.kebersihan.turnaround_median, ket: "" },
            { indikator: "Waktu respon kebersihan rata-rata (menit)", nilai: m.kebersihan.respon_rata, ket: "kotor → mulai dibersihkan" },
            { indikator: "Durasi pembersihan rata-rata (menit)", nilai: m.kebersihan.durasi_rata, ket: "mulai → selesai" },
            { indikator: "Permintaan bed terpenuhi", nilai: m.permintaan.jumlah, ket: "pasien" },
            { indikator: "Waktu tunggu bed rata-rata (menit)", nilai: m.permintaan.tunggu_rata, ket: "permintaan → masuk rawat inap" },
            { indikator: "Waktu tunggu bed median (menit)", nilai: m.permintaan.tunggu_median, ket: "" },
            { indikator: "Pasien pulang", nilai: m.pulang.jumlah, ket: "pasien" },
            { indikator: "Pulang sebelum pukul 12.00 (%)", nilai: m.pulang.persen_sebelum_siang, ket: `${m.pulang.sebelum_siang} pasien` },
            { indikator: "Order pulang → keluar ruangan rata-rata (menit)", nilai: m.pulang.order_ke_keluar_rata, ket: `${m.pulang.dengan_order} pasien dengan order` },
            { indikator: "Order pulang → keluar ruangan median (menit)", nilai: m.pulang.order_ke_keluar_median, ket: "" },
            { indikator: "Pulang tepat estimasi (%)", nilai: m.pulang.persen_tepat_estimasi, ket: `${m.pulang.dengan_estimasi} pasien dengan estimasi` },
          ],
        },
        {
          name: "Tunggu per Sumber",
          title: "WAKTU TUNGGU BED PER SUMBER PERMINTAAN",
          columns: [
            { header: "Sumber", key: "sumber", width: 24 },
            { header: "Pasien", key: "jumlah", width: 10, format: "number" },
            { header: "Rata-rata (menit)", key: "tunggu_rata", width: 18, format: "number" },
            { header: "Median (menit)", key: "tunggu_median", width: 16, format: "number" },
          ],
          rows: m.permintaan.per_sumber.map((r) => ({ ...r, sumber: LABEL_SUMBER[r.sumber] ?? r.sumber })),
          tanpaTotal: true,
        },
      ],
    }).catch((e) => toastGagal(e));

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari" className="w-full sm:w-44">
            <Input type="date" value={p.dari} max={p.sampai} onChange={(e) => setP({ ...p, dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-full sm:w-44" error={!valid ? "Tanggal akhir sebelum tanggal awal" : undefined}>
            <Input type="date" value={p.sampai} min={p.dari} max={toInputDate()} onChange={(e) => setP({ ...p, sampai: e.target.value })} />
          </Field>
          <Button variant="ghost" size="icon" aria-label="Muat ulang" onClick={() => refetch()} loading={isFetching} disabled={!valid}>
            <RefreshCw />
          </Button>
          <Button className="sm:ml-auto" variant="outline" icon={<Download />} disabled={!data} onClick={() => data && unduh(data)}>
            Unduh Excel
          </Button>
        </div>
      </Card>

      {!valid ? null : error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />
      ) : isLoading || !data ? (
        <Skeleton className="h-64 w-full rounded-2xl" />
      ) : (
        <>
          <section className="space-y-3">
            <h3 className="text-sm font-bold text-muted">Kebersihan bed</h3>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <StatCard label="Kebersihan selesai" value={data.kebersihan.jumlah} icon={<Sparkles />} tone="success" />
              <StatCard label="Turnaround rata-rata" value={durasiMenit(data.kebersihan.turnaround_rata)} hint={`Median ${durasiMenit(data.kebersihan.turnaround_median)} · kotor → siap`} icon={<Timer />} />
              <StatCard label="Waktu respon" value={durasiMenit(data.kebersihan.respon_rata)} hint="Kotor → mulai dibersihkan" icon={<Clock />} tone="warning" />
              <StatCard label="Durasi pembersihan" value={durasiMenit(data.kebersihan.durasi_rata)} hint="Mulai → selesai" icon={<Sparkles />} tone="info" />
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-bold text-muted">Pemulangan</h3>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <StatCard label="Pasien pulang" value={data.pulang.jumlah} icon={<BedDouble />} />
              <StatCard label="Pulang sebelum 12.00" value={persen(data.pulang.persen_sebelum_siang)} hint={`${angka(data.pulang.sebelum_siang)} pasien (discharge before noon)`} icon={<Sun />} tone="accent" />
              <StatCard label="Order → keluar ruangan" value={durasiMenit(data.pulang.order_ke_keluar_rata)} hint={`Median ${durasiMenit(data.pulang.order_ke_keluar_median)} · ${angka(data.pulang.dengan_order)} pasien`} icon={<Clock />} tone="warning" />
              <StatCard label="Tepat estimasi pulang" value={persen(data.pulang.persen_tepat_estimasi)} hint={`${angka(data.pulang.dengan_estimasi)} pasien punya estimasi`} icon={<Target />} tone="success" />
            </div>
          </section>

          <Card padded={false}>
            <div className="p-5 pb-0">
              <CardHeader
                title="Waktu tunggu bed"
                description={`${angka(data.permintaan.jumlah)} permintaan terpenuhi · rata-rata ${durasiMenit(data.permintaan.tunggu_rata)} · median ${durasiMenit(data.permintaan.tunggu_median)}`}
                icon={<Clock />}
              />
            </div>
            <DataTable
              rows={data.permintaan.per_sumber}
              rowKey={(r) => r.sumber}
              columns={[
                { key: "sumber", header: "Sumber permintaan", cell: (r) => LABEL_SUMBER[r.sumber] ?? r.sumber },
                { key: "jumlah", header: "Pasien", align: "right", cell: (r) => angka(r.jumlah) },
                { key: "rata", header: "Rata-rata", align: "right", cell: (r) => durasiMenit(r.tunggu_rata) },
                { key: "median", header: "Median", align: "right", cell: (r) => durasiMenit(r.tunggu_median) },
              ]}
              empty={<EmptyState icon={<Clock />} title="Belum ada permintaan bed yang terpenuhi pada periode ini" />}
            />
          </Card>
        </>
      )}
    </div>
  );
}
