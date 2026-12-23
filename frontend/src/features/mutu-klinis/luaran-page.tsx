"use client";

/**
 * INDIKATOR LUARAN KLINIS (N2-18) — mortalitas, readmisi ≤ 30 hari, infeksi daerah operasi, komplikasi,
 * LOS vs target clinical pathway; per DPJP, per diagnosis utama & per unit, dihitung otomatis dari RME.
 * Klik angka untuk menelaah daftar kasus (No. RM + inisial; RME lengkap lewat halaman kunjungan).
 */
import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Activity, BedDouble, HeartPulse, RefreshCcw, Scissors, TriangleAlert } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { DataTable } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { FilterPeriode, awalBulan, pct } from "./shared";

type Agregat = {
  keluar: number; meninggal: number; mortalitas: number | null; meninggal_48: number; mortalitas_48: number | null;
  readmisi_den: number; readmisi: number; readmisi_persen: number | null; readmisi_pantau_belum_lengkap: number;
  komplikasi: number; komplikasi_persen: number | null; los_rata: number | null;
  pathway_den: number; pathway_los_patuh: number; pathway_los_persen: number | null; pathway_keluar: number; pathway_selisih_rata: number | null;
  operasi?: number; ido?: number; ido_persen?: number | null; ido_pantau_belum_lengkap?: number;
};
type Dashboard = {
  periode: { dari: string; sampai: string };
  ringkasan: Agregat;
  per_dpjp: (Agregat & { dokter_id: number; dokter_nama: string; spesialisasi: string | null })[];
  per_diagnosis: (Agregat & { kode: string; nama: string | null })[];
  per_unit: (Agregat & { unit_id: number; unit_nama: string })[];
  definisi: Record<string, string>;
};
type Kasus = { kunjungan_id: number | null; no_registrasi: string | null; no_rm: string; pasien: string; dokter_nama: string | null; unit_nama?: string | null; diagnosis?: string | null; tanggal: string; los?: number; keterangan: string };
type JenisKasus = "MENINGGAL" | "READMISI" | "KOMPLIKASI" | "LOS_LEWAT" | "IDO";
const JUDUL_KASUS: Record<JenisKasus, string> = { MENINGGAL: "Pasien meninggal", READMISI: "Readmisi ≤ 30 hari", KOMPLIKASI: "Pasien dengan komplikasi", LOS_LEWAT: "LOS melebihi target pathway", IDO: "Infeksi daerah operasi" };

/** Tanggal lokal (WIB) — bukan toISOString() yang UTC (00.00–06.59 WIB terbaca kemarin). */
const hariIni = () => toInputDate();

function Tautan({ n, onClick }: { n: number; onClick: () => void }) {
  if (!n) return <span className="tabular">0</span>;
  return (
    <button type="button" onClick={onClick} className="tabular font-semibold text-primary-600 hover:underline">
      {angka(n)}
    </button>
  );
}

export function LuaranPage() {
  const [f, setF] = useUrlState({ dari: awalBulan(), sampai: hariIni(), unit_id: "", tab: "dpjp" });
  const [kasus, setKasus] = useState<{ jenis: JenisKasus; dokter_id?: number; judul: string } | null>(null);
  const units = useQuery({ queryKey: ["unit-options", "semua"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options"), staleTime: 10 * 60_000 });
  const q = { dari: f.dari, sampai: f.sampai, unit_id: f.unit_id || undefined };
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["mutu-luaran", q],
    queryFn: ({ signal }) => api.get<Dashboard>("/mutu/luaran", q, signal),
    placeholderData: keepPreviousData,
    enabled: Boolean(f.dari && f.sampai && f.dari <= f.sampai),
  });
  const daftar = useQuery({
    queryKey: ["mutu-luaran", "kasus", kasus, q],
    queryFn: ({ signal }) => api.get<Kasus[]>("/mutu/luaran/kasus", { ...q, jenis: kasus!.jenis, dokter_id: kasus?.dokter_id }, signal),
    enabled: Boolean(kasus),
  });
  const r = data?.ringkasan;
  const buka = (jenis: JenisKasus, dokter?: { id: number; nama: string }) => setKasus({ jenis, dokter_id: dokter?.id, judul: `${JUDUL_KASUS[jenis]}${dokter ? ` — ${dokter.nama}` : ""}` });

  return (
    <div className="space-y-6">
      <PageHeader title="Indikator Luaran Klinis" description="Mortalitas, readmisi ≤ 30 hari, infeksi daerah operasi, komplikasi & LOS vs clinical pathway — otomatis dari RME (STARKES PMKP/KPS)." />
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 p-4">
          <FilterPeriode dari={f.dari} sampai={f.sampai} onChange={(v) => setF(v)} />
          <Field label="Ruang rawat" className="w-56">
            <Select value={f.unit_id} onChange={(e) => setF({ unit_id: e.target.value })} placeholder="Semua" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} />
          </Field>
          {isFetching && <span className="pb-2 text-xs text-muted">Memuat…</span>}
        </div>
      </Card>
      {f.dari > f.sampai && <Alert tone="warning">Tanggal akhir sebelum tanggal awal.</Alert>}
      {error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : isLoading || !r ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Pasien RI keluar" value={angka(r.keluar)} hint={`LOS rata-rata ${r.los_rata ?? "-"} hari`} icon={<BedDouble />} />
            <StatCard label="Mortalitas" value={pct(r.mortalitas)} hint={`${r.meninggal} meninggal · ≥ 48 jam ${pct(r.mortalitas_48)}`} icon={<HeartPulse />} tone="danger" />
            <StatCard label="Readmisi ≤ 30 hari" value={pct(r.readmisi_persen)} hint={`${r.readmisi} dari ${r.readmisi_den}${r.readmisi_pantau_belum_lengkap ? ` · ${r.readmisi_pantau_belum_lengkap} belum 30 hari` : ""}`} icon={<RefreshCcw />} tone="warning" />
            <StatCard label="Infeksi daerah operasi" value={pct(r.ido_persen ?? null)} hint={`${r.ido ?? 0} dari ${r.operasi ?? 0} operasi`} icon={<Scissors />} tone="info" />
            <StatCard label="Komplikasi" value={pct(r.komplikasi_persen)} hint={`${r.komplikasi} pasien`} icon={<TriangleAlert />} tone="accent" />
            <StatCard label="LOS sesuai pathway" value={pct(r.pathway_los_persen)} hint={`${r.pathway_los_patuh} dari ${r.pathway_den} · selisih rata ${r.pathway_selisih_rata ?? "-"} hr`} icon={<Activity />} tone="success" />
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            {(["MENINGGAL", "READMISI", "KOMPLIKASI", "LOS_LEWAT", "IDO"] as JenisKasus[]).map((j) => (
              <button key={j} type="button" onClick={() => buka(j)} className="rounded-lg border border-border-strong px-3 py-1.5 font-semibold hover:bg-surface-2">
                Telaah: {JUDUL_KASUS[j]}
              </button>
            ))}
          </div>
          <Card padded={false}>
            <div className="px-4 pt-3">
              <Tabs
                value={f.tab}
                onValueChange={(tab) => setF({ tab })}
                items={[
                  { value: "dpjp", label: `Per DPJP (${data.per_dpjp.length})` },
                  { value: "diagnosis", label: "Per diagnosis utama" },
                  { value: "unit", label: "Per ruang" },
                ]}
              >
                <TabPanel value="dpjp">
                  <DataTable
                    columns={[
                      { key: "d", header: "DPJP / operator", cell: (x: Dashboard["per_dpjp"][number]) => <div><p className="font-semibold">{x.dokter_nama}</p>{x.spesialisasi && <p className="text-xs text-muted">{x.spesialisasi}</p>}</div> },
                      { key: "k", header: "Keluar", align: "right", cell: (x) => angka(x.keluar) },
                      { key: "m", header: "Meninggal", align: "right", cell: (x) => <span><Tautan n={x.meninggal} onClick={() => buka("MENINGGAL", { id: x.dokter_id, nama: x.dokter_nama })} /> <span className="text-xs text-muted">{pct(x.mortalitas)}</span></span> },
                      { key: "r", header: "Readmisi", align: "right", cell: (x) => <span><Tautan n={x.readmisi} onClick={() => buka("READMISI", { id: x.dokter_id, nama: x.dokter_nama })} /> <span className="text-xs text-muted">{pct(x.readmisi_persen)}</span></span> },
                      { key: "o", header: "IDO / operasi", align: "right", hideOnMobile: true, cell: (x) => <span><Tautan n={x.ido ?? 0} onClick={() => buka("IDO", { id: x.dokter_id, nama: x.dokter_nama })} /> / {angka(x.operasi ?? 0)}</span> },
                      { key: "c", header: "Komplikasi", align: "right", hideOnMobile: true, cell: (x) => <Tautan n={x.komplikasi} onClick={() => buka("KOMPLIKASI", { id: x.dokter_id, nama: x.dokter_nama })} /> },
                      { key: "l", header: "LOS ≤ pathway", align: "right", hideOnMobile: true, cell: (x) => (x.pathway_den ? `${x.pathway_los_patuh}/${x.pathway_den} (${pct(x.pathway_los_persen)})` : "-") },
                    ]}
                    rows={data.per_dpjp}
                    rowKey={(x) => x.dokter_id}
                  />
                </TabPanel>
                <TabPanel value="diagnosis">
                  <DataTable
                    columns={[
                      { key: "k", header: "ICD-10", cell: (x: Dashboard["per_diagnosis"][number]) => <span className="font-mono text-[13px] font-semibold">{x.kode}</span> },
                      { key: "n", header: "Diagnosis", cell: (x) => x.nama ?? "-" },
                      { key: "j", header: "Keluar", align: "right", cell: (x) => angka(x.keluar) },
                      { key: "m", header: "Mortalitas", align: "right", cell: (x) => `${x.meninggal} (${pct(x.mortalitas)})` },
                      { key: "r", header: "Readmisi", align: "right", hideOnMobile: true, cell: (x) => `${x.readmisi} (${pct(x.readmisi_persen)})` },
                      { key: "l", header: "LOS rata", align: "right", hideOnMobile: true, cell: (x) => x.los_rata ?? "-" },
                    ]}
                    rows={data.per_diagnosis}
                    rowKey={(x) => x.kode}
                  />
                </TabPanel>
                <TabPanel value="unit">
                  <DataTable
                    columns={[
                      { key: "u", header: "Ruang", cell: (x: Dashboard["per_unit"][number]) => x.unit_nama },
                      { key: "j", header: "Keluar", align: "right", cell: (x) => angka(x.keluar) },
                      { key: "m", header: "Mortalitas", align: "right", cell: (x) => `${x.meninggal} (${pct(x.mortalitas)})` },
                      { key: "r", header: "Readmisi", align: "right", cell: (x) => `${x.readmisi} (${pct(x.readmisi_persen)})` },
                      { key: "c", header: "Komplikasi", align: "right", hideOnMobile: true, cell: (x) => `${x.komplikasi} (${pct(x.komplikasi_persen)})` },
                      { key: "l", header: "LOS rata", align: "right", hideOnMobile: true, cell: (x) => x.los_rata ?? "-" },
                    ]}
                    rows={data.per_unit}
                    rowKey={(x) => x.unit_id}
                  />
                </TabPanel>
              </Tabs>
            </div>
          </Card>
          <Card>
            <CardHeader title="Definisi operasional" description="Disepakati Komite Mutu & Komite Medik; data otomatis dari RME (kunjungan, diagnosis, laporan operasi, surveilans PPI, clinical pathway)." />
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              {Object.entries(data.definisi).map(([k, v]) => <li key={k}><span className="font-semibold text-fg">{k.replaceAll("_", " ")}</span>: {v}</li>)}
            </ul>
          </Card>
        </>
      )}
      <Drawer open={Boolean(kasus)} onOpenChange={(o) => !o && setKasus(null)} width="max-w-3xl" title={kasus?.judul ?? "Kasus"} description="Identitas diminimalkan (No. RM + inisial). Membuka RME tercatat di log akses rekam medis.">
        <DataTable
          columns={[
            { key: "t", header: "Tanggal", cell: (x: Kasus) => x.tanggal },
            { key: "p", header: "Pasien", cell: (x) => <div><p className="font-semibold">{x.pasien}</p><p className="text-xs text-muted">RM {x.no_rm}{x.no_registrasi ? ` · ${x.no_registrasi}` : ""}</p></div> },
            { key: "d", header: "DPJP", hideOnMobile: true, cell: (x) => x.dokter_nama ?? "-" },
            { key: "k", header: "Keterangan", cell: (x) => <div><p>{x.keterangan}</p>{x.diagnosis && <p className="text-xs text-muted">{x.diagnosis}</p>}</div> },
            { key: "a", header: "", cell: (x) => (x.kunjungan_id ? <Link href={`/kunjungan/${x.kunjungan_id}`} className="text-sm font-semibold text-primary-600 hover:underline">RME</Link> : null) },
          ]}
          rows={daftar.data}
          rowKey={(x) => `${x.kunjungan_id}-${x.tanggal}-${x.keterangan}`}
          loading={daftar.isLoading}
          error={daftar.error ? errorMessage(daftar.error) : null}
          onRetry={() => daftar.refetch()}
        />
      </Drawer>
    </div>
  );
}
