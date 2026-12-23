"use client";

/**
 * MONITOR INTEGRASI — /monitor-integrasi
 * Log gabungan panggilan BPJS (VClaim, Antrean, Aplicares, Apotek, E-Klaim) & SATUSEHAT dari
 * integrasi_log, plus analitik: volume per hari per layanan, tingkat sukses, latensi, galat teratas,
 * antrean SATUSEHAT per fase, dan pengiriman TaskID Antrean BPJS.
 * Filter (layanan + rentang tanggal) satu baris di atas, berlaku untuk kedua tab; tersimpan di URL.
 */
import { useMemo, useState } from "react";
import { Activity, AlertTriangle, ArrowDownLeft, ArrowUpRight, CheckCircle2, Gauge, ListTree, Timer } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { angka, relatif, tanggalJam, toInputDate } from "@/lib/format";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { TrendChart } from "@/features/dashboard/charts-lazy";
import { Meter, useSeriesColors } from "@/features/dashboard/charts-dasar";
import { useAnalitikIntegrasi, useLayananIntegrasi, useLogDetail, useLogIntegrasi, type Analitik, type LogRingkas } from "./api";

const TASK_LABEL: Record<number, string> = {
  1: "Mulai tunggu admisi",
  2: "Mulai layan admisi",
  3: "Mulai tunggu poli",
  4: "Mulai layan poli",
  5: "Selesai poli / tunggu farmasi",
  6: "Mulai buat obat",
  7: "Obat selesai",
  99: "Batal",
};
const STATUS_SS = ["PENDING", "PROSES", "TERKIRIM", "GAGAL", "DILEWATI"] as const;
const persen = (r: number | null | undefined) => (r == null ? "-" : `${angka(r * 100, 1)}%`);
const ms = (n: number | null | undefined) => (n == null ? "-" : n >= 1000 ? `${angka(n / 1000, 1)} dtk` : `${angka(n)} ms`);

function hariMundur(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return toInputDate(d);
}

/** Daftar tanggal YYYY-MM-DD dari..sampai (inklusif) — hari tanpa panggilan tetap tampil (0). */
function rentangHari(dari: string, sampai: string) {
  const out: string[] = [];
  const d = new Date(`${dari}T00:00:00`);
  const akhir = new Date(`${sampai}T00:00:00`);
  while (d <= akhir && out.length < 100) {
    out.push(toInputDate(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export function MonitorIntegrasiPage() {
  const [s, setS] = useUrlState({ tab: "analitik", kode: "", dari: hariMundur(6), sampai: toInputDate(), status: "", q: "", page: "1" });
  const layanan = useLayananIntegrasi();
  const namaLayanan = (k: string) => layanan.data?.find((l) => l.kode === k)?.nama ?? k;
  const filter = { kode: s.kode || undefined, dari: s.dari || undefined, sampai: s.sampai || undefined };

  return (
    <div>
      <PageHeader title="Monitor Integrasi" description="Log gabungan & analitik bridging BPJS dan SATUSEHAT. Isi request/response sudah disamarkan saat dicatat." />
      <Card className="mb-5">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs font-semibold text-muted">
            Layanan
            <Select value={s.kode} onChange={(e) => setS({ kode: e.target.value, page: "1" })} className="w-64" placeholder="Semua layanan" options={(layanan.data ?? []).map((l) => ({ value: l.kode, label: l.nama }))} />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-muted">
            Dari
            <Input type="date" value={s.dari} max={s.sampai} onChange={(e) => setS({ dari: e.target.value, page: "1" })} className="w-44" />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-muted">
            Sampai
            <Input type="date" value={s.sampai} min={s.dari} max={toInputDate()} onChange={(e) => setS({ sampai: e.target.value, page: "1" })} className="w-44" />
          </label>
          <div className="flex gap-1 pb-0.5">
            {[
              { l: "Hari ini", n: 0 },
              { l: "7 hari", n: 6 },
              { l: "30 hari", n: 29 },
            ].map((p) => (
              <button
                key={p.l}
                type="button"
                onClick={() => setS({ dari: hariMundur(p.n), sampai: toInputDate(), page: "1" })}
                className="h-9 rounded-lg border border-border px-2.5 text-xs font-semibold text-muted hover:border-border-strong hover:text-fg"
              >
                {p.l}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <Tabs
        value={s.tab}
        onValueChange={(v) => setS({ tab: v })}
        items={[
          { value: "analitik", label: "Analitik", icon: <Gauge /> },
          { value: "log", label: "Log panggilan", icon: <ListTree /> },
        ]}
      >
        <TabPanel value="analitik">
          <AnalitikPanel filter={filter} namaLayanan={namaLayanan} onPilihLayanan={(kode) => setS({ kode, page: "1" })} onLihatGagal={(kode) => setS({ tab: "log", kode, status: "gagal", page: "1" })} />
        </TabPanel>
        <TabPanel value="log">
          <LogPanel filter={filter} status={s.status} q={s.q} page={Number(s.page) || 1} namaLayanan={namaLayanan} setS={setS} />
        </TabPanel>
      </Tabs>
    </div>
  );
}

// =============================================================================
// ANALITIK
// =============================================================================
function AnalitikPanel({
  filter,
  namaLayanan,
  onPilihLayanan,
  onLihatGagal,
}: {
  filter: { kode?: string; dari?: string; sampai?: string };
  namaLayanan: (k: string) => string;
  onPilihLayanan: (kode: string) => void;
  onLihatGagal: (kode: string) => void;
}) {
  const { data, isLoading, error, refetch } = useAnalitikIntegrasi(filter);
  const hari = useMemo(() => (data ? rentangHari(data.dari, data.sampai) : []), [data]);
  const tren = useMemo(() => {
    if (!data) return [];
    const m = new Map(hari.map((t) => [t, { tanggal: t, total: 0, gagal: 0 }]));
    for (const r of data.per_hari) {
      const x = m.get(r.tanggal);
      if (x) {
        x.total += r.total;
        x.gagal += r.gagal;
      }
    }
    return [...m.values()];
  }, [data, hari]);

  if (error && !data) return <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />;
  if (isLoading || !data) return <Skeleton className="h-96 w-full rounded-2xl" />;
  const r = data.ringkasan;
  const labelTgl = (v: string) => new Date(`${v}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short" });

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total panggilan" value={angka(r.total)} icon={<Activity />} hint={`${labelTgl(data.dari)} – ${labelTgl(data.sampai)}`} />
        <StatCard label="Tingkat sukses" value={persen(r.rasio_sukses)} icon={<CheckCircle2 />} tone={r.rasio_sukses != null && r.rasio_sukses < 0.95 ? "warning" : "success"} hint={`${angka(r.sukses)} sukses`} />
        <StatCard label="Gagal" value={angka(r.gagal)} icon={<AlertTriangle />} tone={r.gagal ? "danger" : "primary"} hint="HTTP ≥ 400, kode respon bukan sukses, atau galat jaringan" />
        <StatCard label="Latensi rata-rata" value={ms(r.rata_ms)} icon={<Timer />} tone="info" />
      </div>

      <Card>
        <CardHeader title="Volume panggilan per hari" description={filter.kode ? namaLayanan(filter.kode) : "Semua layanan yang Anda pantau"} />
        {r.total === 0 ? (
          <EmptyState title="Belum ada panggilan pada rentang ini" />
        ) : (
          <TrendChart
            data={tren}
            x="tanggal"
            height={240}
            xFormat={labelTgl}
            series={[
              { key: "total", label: "Total panggilan" },
              { key: "gagal", label: "Gagal" },
            ]}
          />
        )}
      </Card>

      <Card padded={false}>
        <div className="p-5 pb-0">
          <CardHeader title="Per layanan" description="Klik baris untuk memfilter layanan; batang kecil = volume harian (bagian gelap = gagal)." />
        </div>
        <PerLayanan data={data} hari={hari} namaLayanan={namaLayanan} onPilih={onPilihLayanan} />
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card padded={false}>
          <div className="p-5 pb-0">
            <CardHeader title="Galat teratas" description="10 galat paling sering pada rentang ini" />
          </div>
          <DataTable
            rows={data.galat_teratas}
            rowKey={(g) => `${g.kode}|${g.kode_galat}|${g.pesan}`}
            onRowClick={(g) => onLihatGagal(g.kode)}
            empty={<p className="py-8 text-center text-sm text-muted">Tidak ada galat pada rentang ini.</p>}
            columns={[
              { key: "kode", header: "Layanan", cell: (g) => <span className="text-xs font-semibold">{namaLayanan(g.kode)}</span> },
              { key: "galat", header: "Kode", cell: (g) => <Badge tone="danger">{g.kode_galat}</Badge> },
              { key: "pesan", header: "Pesan", cell: (g) => <span className="line-clamp-2 text-xs text-muted">{g.pesan}</span> },
              { key: "n", header: "Jumlah", align: "right", className: "tabular font-semibold", cell: (g) => angka(g.jumlah) },
              { key: "t", header: "Terakhir", hideOnMobile: true, className: "whitespace-nowrap text-xs text-muted", cell: (g) => relatif(g.terakhir) },
            ]}
          />
        </Card>

        <div className="space-y-5">
          {data.satusehat && <AntreanSatusehat ss={data.satusehat} />}
          {data.taskid && <TaskIdBpjs rows={data.taskid} />}
        </div>
      </div>
    </div>
  );
}

function PerLayanan({ data, hari, namaLayanan, onPilih }: { data: Analitik; hari: string[]; namaLayanan: (k: string) => string; onPilih: (kode: string) => void }) {
  const [warna] = useSeriesColors();
  const perKode = useMemo(() => {
    const m = new Map<string, Map<string, { total: number; gagal: number }>>();
    for (const r of data.per_hari) {
      if (!m.has(r.kode)) m.set(r.kode, new Map());
      m.get(r.kode)!.set(r.tanggal, { total: r.total, gagal: r.gagal });
    }
    return m;
  }, [data]);
  const rows = [...data.per_layanan].sort((a, b) => b.total - a.total);

  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.kode}
      onRowClick={(r) => onPilih(r.kode)}
      empty={<p className="py-8 text-center text-sm text-muted">Belum ada panggilan.</p>}
      columns={[
        { key: "kode", header: "Layanan", cell: (r) => <span className="font-semibold">{namaLayanan(r.kode)}</span> },
        {
          key: "tren",
          header: "Volume harian",
          hideOnMobile: true,
          cell: (r) => {
            const seri = hari.map((t) => ({ t, ...(perKode.get(r.kode)?.get(t) ?? { total: 0, gagal: 0 }) }));
            const maks = Math.max(1, ...seri.map((x) => x.total));
            const lebar = 100 / Math.max(1, seri.length);
            return (
              <svg viewBox="0 0 100 28" preserveAspectRatio="none" className="h-7 w-40" role="img" aria-label={`Volume harian ${namaLayanan(r.kode)}`}>
                {seri.map((x, i) => {
                  const h = (x.total / maks) * 26;
                  const hg = (x.gagal / maks) * 26;
                  return (
                    <g key={x.t}>
                      <title>{`${x.t}: ${angka(x.total)} panggilan, ${angka(x.gagal)} gagal`}</title>
                      <rect x={i * lebar + lebar * 0.12} y={28 - h} width={lebar * 0.76} height={Math.max(h, x.total ? 0.8 : 0)} fill={warna} opacity={0.45} />
                      {hg > 0 && <rect x={i * lebar + lebar * 0.12} y={28 - hg} width={lebar * 0.76} height={Math.max(hg, 0.8)} fill="var(--danger)" />}
                    </g>
                  );
                })}
              </svg>
            );
          },
        },
        { key: "total", header: "Panggilan", align: "right", className: "tabular", cell: (r) => angka(r.total) },
        {
          key: "sukses",
          header: "Sukses",
          className: "w-40",
          cell: (r) => {
            const rasio = r.total ? (r.total - r.gagal) / r.total : 0;
            return (
              <Meter value={r.total - r.gagal} max={r.total} tone={rasio < 0.9 ? "danger" : rasio < 0.98 ? "warning" : "primary"}>
                <p className="tabular mt-1 text-xs text-muted">
                  {persen(r.total ? rasio : null)} · {angka(r.gagal)} gagal
                </p>
              </Meter>
            );
          },
        },
        { key: "rata", header: "Rata-rata", align: "right", className: "tabular whitespace-nowrap", cell: (r) => ms(r.rata_ms) },
        { key: "maks", header: "Maks", align: "right", hideOnMobile: true, className: "tabular whitespace-nowrap", cell: (r) => ms(r.maks_ms) },
        { key: "lambat", header: "≥ 5 dtk", align: "right", hideOnMobile: true, className: "tabular", cell: (r) => angka(r.lambat) },
        { key: "akhir", header: "Terakhir", hideOnMobile: true, className: "whitespace-nowrap text-xs text-muted", cell: (r) => relatif(r.terakhir) },
      ]}
    />
  );
}

function AntreanSatusehat({ ss }: { ss: NonNullable<Analitik["satusehat"]> }) {
  const fase = [...new Set(ss.per_fase.map((r) => r.fase))];
  const nilai = (f: string, st: string) => ss.per_fase.find((r) => r.fase === f && r.status === st)?.jumlah ?? 0;
  const tertunda = (st: string) => ss.tertunda.find((r) => r.status === st)?.jumlah ?? 0;
  return (
    <Card>
      <CardHeader title="Antrean SATUSEHAT per fase" description="Kiriman yang dibuat pada rentang ini (per kunjungan × fase)" />
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        <Badge tone="warning">Menunggu kirim (saat ini): {angka(tertunda("PENDING") + tertunda("PROSES"))}</Badge>
        <Badge tone={tertunda("GAGAL") ? "danger" : "neutral"}>Gagal (saat ini): {angka(tertunda("GAGAL"))}</Badge>
      </div>
      {!fase.length ? (
        <p className="py-6 text-center text-sm text-muted">Belum ada antrean kiriman pada rentang ini.</p>
      ) : (
        <div className="scrollbar-thin overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-2 pr-3 font-semibold">Fase</th>
                {STATUS_SS.map((st) => (
                  <th key={st} className="px-2 py-2 text-right font-semibold">
                    {st.charAt(0) + st.slice(1).toLowerCase()}
                  </th>
                ))}
                <th className="py-2 pl-3 font-semibold">Terkirim</th>
              </tr>
            </thead>
            <tbody>
              {fase.map((f) => {
                const total = STATUS_SS.reduce((a, st) => a + nilai(f, st), 0) || 1;
                return (
                  <tr key={f} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3 font-semibold">{f}</td>
                    {STATUS_SS.map((st) => (
                      <td key={st} className={`tabular px-2 py-2 text-right ${st === "GAGAL" && nilai(f, st) ? "font-bold text-danger" : ""}`}>
                        {angka(nilai(f, st))}
                      </td>
                    ))}
                    <td className="w-28 py-2 pl-3">
                      <Meter value={nilai(f, "TERKIRIM")} max={total} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function TaskIdBpjs({ rows }: { rows: NonNullable<Analitik["taskid"]> }) {
  const total = rows.reduce((a, r) => a + r.total, 0);
  const terkirim = rows.reduce((a, r) => a + r.terkirim, 0);
  return (
    <Card>
      <CardHeader title="TaskID Antrean BPJS" description={`Waktu layanan tercatat pada rentang ini · ${persen(total ? terkirim / total : null)} terkirim ke BPJS`} />
      {!rows.length ? (
        <p className="py-6 text-center text-sm text-muted">Belum ada TaskID tercatat.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const rasio = r.total ? r.terkirim / r.total : 0;
            return (
              <li key={r.task_id}>
                <Meter value={r.terkirim} max={r.total} label={`Task ${r.task_id} — ${TASK_LABEL[r.task_id] ?? "Lainnya"}`} tone={rasio < 0.8 ? "danger" : rasio < 0.95 ? "warning" : "primary"}>
                  <p className="tabular mt-1 text-xs text-muted">
                    {angka(r.terkirim)} / {angka(r.total)} terkirim{r.gagal ? ` · ${angka(r.gagal)} ditolak BPJS` : ""}
                    {r.total - r.terkirim - r.gagal > 0 ? ` · ${angka(r.total - r.terkirim - r.gagal)} belum dikirim` : ""}
                  </p>
                </Meter>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// =============================================================================
// LOG
// =============================================================================
function Pretty({ text }: { text: string | null }) {
  if (!text) return <p className="text-sm text-subtle">—</p>;
  let out = text;
  try {
    out = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    /* bukan JSON */
  }
  return <pre className="scrollbar-thin max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-surface-2 p-3 font-mono text-xs leading-relaxed">{out}</pre>;
}

function LogPanel({
  filter,
  status,
  q,
  page,
  namaLayanan,
  setS,
}: {
  filter: { kode?: string; dari?: string; sampai?: string };
  status: string;
  q: string;
  page: number;
  namaLayanan: (k: string) => string;
  setS: (p: Record<string, string>) => void;
}) {
  const { data, isLoading, error, refetch } = useLogIntegrasi({ ...filter, status: status || undefined, q: q.length >= 3 ? q : undefined, page });
  const [detailId, setDetailId] = useState<number | null>(null);
  const detail = useLogDetail(detailId);
  const d = detail.data;

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select
          value={status}
          onChange={(e) => setS({ status: e.target.value, page: "1" })}
          className="w-44"
          placeholder="Semua status"
          options={[
            { value: "sukses", label: "Sukses" },
            { value: "gagal", label: "Gagal" },
          ]}
        />
        <SearchInput value={q} onChange={(v) => setS({ q: v, page: "1" })} placeholder="Cari No. SEP / No. registrasi / endpoint / pesan (min. 3 huruf)" className="min-w-64 flex-1" />
      </div>
      {q.length > 0 && q.length < 3 && (
        <Alert tone="info" className="m-4">
          Ketik minimal 3 karakter untuk mencari.
        </Alert>
      )}
      <DataTable<LogRingkas>
        rows={data?.data}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        onRowClick={(r) => setDetailId(r.id)}
        empty={<p className="py-10 text-center text-sm text-muted">Belum ada log untuk filter ini.</p>}
        columns={[
          { key: "waktu", header: "Waktu", className: "whitespace-nowrap text-xs", cell: (r) => tanggalJam(r.created_at) },
          { key: "kode", header: "Layanan", cell: (r) => <span className="whitespace-nowrap text-xs font-semibold">{namaLayanan(r.kode)}</span> },
          {
            key: "endpoint",
            header: "Endpoint",
            cell: (r) => (
              <span className="flex items-center gap-1.5 font-mono text-xs">
                {r.arah === "MASUK" ? <ArrowDownLeft className="size-3.5 shrink-0 text-info" aria-label="Masuk" /> : <ArrowUpRight className="size-3.5 shrink-0 text-muted" aria-label="Keluar" />}
                <b>{r.method}</b> <span className="line-clamp-1 max-w-80 break-all">{r.endpoint}</span>
                {r.klien ? <span className="ml-1 whitespace-nowrap text-[11px] text-muted" title="Identitas klien API">· {r.klien}</span> : null}
              </span>
            ),
          },
          {
            key: "hasil",
            header: "Hasil",
            cell: (r) => <Badge tone={r.sukses ? "success" : "danger"}>{r.sukses ? "Sukses" : "Gagal"}{(r.kode_respon ?? r.status_http) != null ? ` · ${r.kode_respon ?? r.status_http}` : ""}</Badge>,
          },
          { key: "pesan", header: "Pesan", hideOnMobile: true, cell: (r) => <span className="line-clamp-1 max-w-72 text-xs text-muted">{r.pesan ?? "-"}</span> },
          { key: "durasi", header: "Durasi", align: "right", className: "tabular whitespace-nowrap", cell: (r) => ms(r.durasi_ms) },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />

      <Drawer
        open={detailId != null}
        onOpenChange={(o) => !o && setDetailId(null)}
        title={`Log #${detailId ?? ""}`}
        description={d ? `${namaLayanan(d.kode)} · ${tanggalJam(d.created_at)}` : undefined}
      >
        {detail.isLoading ? (
          <Skeleton className="h-64 w-full rounded-xl" />
        ) : detail.error ? (
          <ErrorState message={errorMessage(detail.error)} error={detail.error} onRetry={() => void detail.refetch()} />
        ) : d ? (
          <div className="space-y-5">
            <DescList
              items={[
                { label: "Hasil", value: <Badge tone={d.sukses ? "success" : "danger"}>{d.sukses ? "Sukses" : "Gagal"}</Badge> },
                { label: "Arah", value: d.arah === "MASUK" ? "Masuk (dipanggil pihak luar)" : "Keluar (RS memanggil)" },
                { label: "Endpoint", value: <span className="break-all font-mono text-xs">{`${d.method ?? ""} ${d.endpoint ?? ""}`}</span> },
                { label: "Klien API", value: d.klien ? <span className="font-mono text-xs">{d.klien}</span> : "-" },
                { label: "Status HTTP", value: d.status_http ?? "-" },
                { label: "Kode respon", value: d.kode_respon ?? "-" },
                { label: "Durasi", value: ms(d.durasi_ms) },
                { label: "Pengguna", value: d.pengguna_nama ?? "Sistem / otomatis" },
                { label: "Pesan", value: d.pesan ?? "-" },
              ]}
            />
            <div>
              <p className="mb-1.5 text-sm font-bold">Request</p>
              <Pretty text={d.request} />
            </div>
            <div>
              <p className="mb-1.5 text-sm font-bold">Response</p>
              <Pretty text={d.response} />
            </div>
          </div>
        ) : null}
      </Drawer>
    </Card>
  );
}
