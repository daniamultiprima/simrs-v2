"use client";

/**
 * LAPORAN SKOR SARANA TEMPAT TIDUR — % TT KRIS (kamar memenuhi 12 kriteria), % TT JKN,
 * % TT isolasi vs target (Pengaturan), rekap per ruang, per kriteria, dan kamar bermasalah.
 * Persentase dihitung dari TOTAL TT aktif unit rawat.
 */
import { CheckCircle2, CircleAlert, Download, TriangleAlert } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { cn } from "@/lib/cn";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { STATUS_KRIS, useLaporanKris, useUnitRawat, type Indikator, type LaporanKris, type StatusKris } from "./api";

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

function IndikatorCard({ i }: { i: Indikator }) {
  const lebar = Math.min(100, i.persen);
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] font-medium text-muted">{i.label}</p>
        {i.tercapai ? (
          <Badge tone="success">
            <CheckCircle2 className="size-3" /> Tercapai
          </Badge>
        ) : (
          <Badge tone="warning">
            <CircleAlert className="size-3" /> Belum
          </Badge>
        )}
      </div>
      <p className="tabular text-3xl font-extrabold tracking-tight">
        {angka(i.persen, 1)}%<span className="ml-2 text-sm font-semibold text-muted">target ≥ {angka(i.target, 1)}%</span>
      </p>
      <div className="relative h-2.5 w-full rounded-full bg-surface-3" role="img" aria-label={`${angka(i.persen, 1)} persen dari target ${angka(i.target, 1)} persen`}>
        <span className={cn("absolute inset-y-0 left-0 rounded-full", i.tercapai ? "bg-success" : "bg-warning")} style={{ width: `${lebar}%` }} />
        <span className="absolute -top-1 h-4.5 w-0.5 bg-fg" style={{ left: `${Math.min(100, i.target)}%` }} title={`Target ${i.target}%`} />
      </div>
      <p className="text-xs text-subtle">{angka(i.jumlah)} TT</p>
    </Card>
  );
}

function unduh(d: LaporanKris, namaUnit: string | null) {
  return exportExcel({
    filename: `kris-skor-sarana-tt-${d.tanggal}`,
    sheets: [
      {
        name: "Skor",
        title: "SKOR SARANA TEMPAT TIDUR (KRIS, JKN, ISOLASI)",
        subtitle: `Per ${tanggal(d.tanggal)}${namaUnit ? ` · ${namaUnit}` : ""} · RS ${d.pengaturan.kepemilikan === "PEMERINTAH" ? "pemerintah" : "swasta"} · total ${d.tt.total} TT`,
        tanpaTotal: true,
        columns: [
          { header: "Indikator", key: "label", width: 44 },
          { header: "Jumlah TT", key: "jumlah", width: 12, format: "number" },
          { header: "Persen (%)", key: "persen", width: 12, format: "number" },
          { header: "Target (%)", key: "target", width: 12, format: "number" },
          { header: "Tercapai", key: "tercapai", width: 10 },
        ],
        rows: d.skor.indikator.map((i) => ({ ...i, tercapai: i.tercapai ? "Ya" : "Tidak" })),
      },
      {
        name: "Per Ruang",
        title: "SARANA TT PER RUANG",
        columns: [
          { header: "Ruang", key: "unit_nama", width: 30 },
          { header: "Jenis", key: "unit_jenis", width: 16 },
          { header: "Kamar", key: "kamar", width: 8, format: "number" },
          { header: "TT", key: "tt", width: 8, format: "number" },
          { header: "TT KRIS", key: "tt_kris", width: 10, format: "number" },
          { header: "TT JKN", key: "tt_jkn", width: 10, format: "number" },
          { header: "TT isolasi", key: "tt_isolasi", width: 10, format: "number" },
          { header: "TT dikecualikan", key: "tt_dikecualikan", width: 14, format: "number" },
        ],
        rows: d.per_unit,
      },
      {
        name: "Per Kriteria",
        title: "PEMENUHAN 12 KRITERIA (PENILAIAN TERAKHIR TIAP KAMAR)",
        tanpaTotal: true,
        columns: [
          { header: "Kode", key: "kode", width: 8 },
          { header: "Kriteria", key: "label", width: 50 },
          { header: "Kamar dinilai", key: "dinilai", width: 14, format: "number" },
          { header: "Kamar memenuhi", key: "memenuhi", width: 16, format: "number" },
          { header: "Persen (%)", key: "persen", width: 12, format: "number" },
        ],
        rows: d.per_kriteria.map((k) => ({ ...k, persen: pct(k.memenuhi, k.dinilai) })),
      },
      {
        name: "Kamar Bermasalah",
        title: "KAMAR BELUM MEMENUHI / PERLU TINDAK LANJUT",
        tanpaTotal: true,
        columns: [
          { header: "Kamar", key: "nama", width: 24 },
          { header: "Ruang", key: "unit_nama", width: 28 },
          { header: "Status", key: "status", width: 16 },
          { header: "Skor", key: "kris_skor", width: 8, format: "number" },
          { header: "Peringatan", key: "peringatan", width: 70 },
        ],
        rows: d.kamar_bermasalah.map((k) => ({ ...k, status: STATUS_KRIS[k.kris_status_efektif].label, peringatan: k.peringatan.join("; ") })),
      },
    ],
  });
}

export function LaporanTab({ unit, onUnit, onStatus, onBukaKamar }: { unit: string; onUnit: (u: string) => void; onStatus: (s: StatusKris) => void; onBukaKamar: (id: number) => void }) {
  const units = useUnitRawat();
  const { data: d, isLoading, error, refetch } = useLaporanKris(unit);
  const namaUnit = units.data?.find((u) => String(u.value) === unit)?.label ?? null;

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <Select aria-label="Ruang" className="w-full sm:w-64" value={unit} onChange={(e) => onUnit(e.target.value)} placeholder="Semua ruang rawat" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} />
          {d && (
            <p className="text-sm text-muted">
              Per {tanggal(d.tanggal)} · <b className="text-fg">{d.skor.tercapai}</b> dari {d.skor.jumlah_indikator} indikator tercapai · RS {d.pengaturan.kepemilikan === "PEMERINTAH" ? "pemerintah" : "swasta"}
            </p>
          )}
          <Button className="sm:ml-auto" variant="outline" icon={<Download />} disabled={!d} onClick={() => d && unduh(d, namaUnit).catch((e) => toastGagal(e))}>
            Unduh Excel
          </Button>
        </div>
      </Card>

      {error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />
      ) : isLoading || !d ? (
        <Skeleton className="h-72 w-full rounded-2xl" />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {d.skor.indikator.map((i) => (
              <IndikatorCard key={i.kode} i={i} />
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
            {[
              ["Total TT", d.tt.total],
              ["TT di ruang KRIS", d.tt.kris_peruntukan],
              ["TT dikecualikan", d.tt.dikecualikan],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-xl border border-border bg-surface px-3 py-2.5">
                <p className="text-xs text-muted">{k}</p>
                <p className="tabular text-xl font-bold">{angka(v as number)}</p>
              </div>
            ))}
            {(Object.keys(STATUS_KRIS) as StatusKris[]).map((s) => (
                <button key={s} type="button" onClick={() => onStatus(s)} className="rounded-xl border border-border bg-surface px-3 py-2.5 text-left hover:border-primary-300">
                  <p className="text-xs text-muted">Kamar {STATUS_KRIS[s].label.toLowerCase()}</p>
                  <p className="tabular text-xl font-bold">{angka(d.per_status[s])}</p>
                </button>
              ))}
          </div>

          <Card padded={false}>
            <div className="p-5 pb-0">
              <CardHeader title="Per ruang" description="TT KRIS = TT di kamar berstatus memenuhi 12 kriteria." />
            </div>
            <DataTable
              rows={d.per_unit}
              rowKey={(u) => u.unit_id}
              onRowClick={(u) => onUnit(String(u.unit_id))}
              columns={[
                { key: "u", header: "Ruang", cell: (u) => <div><p className="font-semibold">{u.unit_nama}</p><p className="text-xs text-muted">{u.unit_jenis} · {u.kamar} kamar</p></div> },
                { key: "tt", header: "TT", align: "right", cell: (u) => angka(u.tt) },
                { key: "kris", header: "TT KRIS", align: "right", cell: (u) => `${angka(u.tt_kris)} (${angka(pct(u.tt_kris, u.tt), 1)}%)` },
                { key: "jkn", header: "TT JKN", align: "right", cell: (u) => `${angka(u.tt_jkn)} (${angka(pct(u.tt_jkn, u.tt), 1)}%)` },
                { key: "iso", header: "Isolasi", align: "right", hideOnMobile: true, cell: (u) => angka(u.tt_isolasi) },
                { key: "kec", header: "Dikecualikan", align: "right", hideOnMobile: true, cell: (u) => angka(u.tt_dikecualikan) },
              ]}
              empty={<EmptyState title="Belum ada ruang rawat" />}
            />
          </Card>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <Card padded={false}>
              <div className="p-5 pb-0">
                <CardHeader title="Pemenuhan per kriteria" description="Dari penilaian terakhir setiap kamar yang tidak dikecualikan." />
              </div>
              <ul className="divide-y divide-border">
                {d.per_kriteria.map((k) => {
                  const p = pct(k.memenuhi, k.dinilai);
                  return (
                    <li key={k.kode} className="px-5 py-2.5">
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0">
                          <b className="mr-1.5 text-primary-700 dark:text-primary-300">{k.kode}</b>
                          {k.label}
                        </span>
                        <span className="tabular shrink-0 text-xs text-muted">{k.dinilai ? `${k.memenuhi}/${k.dinilai} kamar` : "belum dinilai"}</span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full rounded-full bg-surface-3">
                        <span className={cn("block h-full rounded-full", p === 100 ? "bg-success" : p >= 50 ? "bg-warning" : "bg-danger")} style={{ width: `${k.dinilai ? Math.max(p, 2) : 0}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>

            <Card padded={false}>
              <div className="p-5 pb-0">
                <CardHeader title="Kamar perlu tindak lanjut" description="Belum memenuhi atau data kamar belum sesuai." icon={<TriangleAlert />} />
              </div>
              {!d.kamar_bermasalah.length ? (
                <EmptyState icon={<CheckCircle2 />} title="Tidak ada kamar bermasalah" />
              ) : (
                <ul className="max-h-[480px] divide-y divide-border overflow-y-auto">
                  {d.kamar_bermasalah.map((k) => (
                    <li key={k.id}>
                      <button type="button" className="w-full px-5 py-3 text-left hover:bg-surface-2" onClick={() => onBukaKamar(k.id)}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold">
                            {k.nama} <span className="text-xs font-normal text-muted">· {k.unit_nama}</span>
                          </p>
                          <StatusBadge status={k.kris_status_efektif} map={STATUS_KRIS} />
                        </div>
                        {k.peringatan.length > 0 && (
                          <ul className="mt-1 list-disc pl-4 text-xs text-muted">
                            {k.peringatan.map((p) => (
                              <li key={p}>{p}</li>
                            ))}
                          </ul>
                        )}
                        {k.kris_skor != null && <p className="mt-1 text-xs text-muted">Skor terakhir {k.kris_skor}/12</p>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
