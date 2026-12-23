"use client";

/**
 * RRT / CODE BLUE — papan aktivasi berjalan (realtime), log aktivasi, dan laporan waktu respons.
 * Aktivasi otomatis dibuat server bila NEWS2 ≥ 7 di bangsal (bukan ICU/OK/IGD); aktivasi manual
 * (RRT / Code Blue) dari tombol "Aktifkan". Realtime: room `unit:RRT` (rrt:aktivasi, rrt:update).
 */
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Activity, BellRing, ClipboardList, FileText, HeartPulse, Printer, RefreshCw, Siren, Timer, Users } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { angka, jenisKelamin, tanggal, tanggalJam, toInputDate, umur } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { PenandaAlatBantu } from "@/components/samd/penanda-alat-bantu";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { EmptyState, ErrorState, Skeleton, Spinner } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { ExportMenu } from "@/components/shared/export-menu";
import { LABEL_HASIL, LABEL_JENIS, STATUS_RRT, lamaDetik, lokasiRrt, menit, useRrt, useRrtAktif, useRrtLaporan, useRrtLog, type AktivasiRrt, type HasilRrt } from "./api";
import { AksiRrt } from "./aksi-rrt";
import { AktivasiRrtDialog } from "./aktivasi-dialog";

type PayloadRealtime = { id: number; no_aktivasi: string; jenis: "RRT" | "CODE_BLUE"; pemicu: string; status: string; unit_nama: string | null; lokasi: string | null; skor_news2: number | null };

const hariLalu = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));

/** Detik berjalan sejak `waktu` — diperbarui tiap detik. */
function useSekarang(aktif: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!aktif) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [aktif]);
  return now;
}
const detikSejak = (waktu: string, now: number) => Math.max(0, (now - new Date(waktu.replace(" ", "T")).getTime()) / 1000);

export function RrtPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [url, setUrl] = useUrlState({ tab: "papan" });
  const [aktivasi, setAktivasi] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const bolehLihat = can("rrt.lihat", "rrt.respon");
  const bolehAktifkan = can("rrt.aktifkan", "rrt.respon");

  useSocketEvent<PayloadRealtime>(bolehLihat ? "unit:RRT" : null, "rrt:aktivasi", (p) => {
    qc.invalidateQueries({ queryKey: ["rrt"] });
    const pesan = `${LABEL_JENIS[p.jenis]} ${p.no_aktivasi} — ${lokasiRrt(p)}${p.skor_news2 !== null ? ` · NEWS2 ${p.skor_news2}` : ""}`;
    toast.error(pesan, { duration: 30_000, icon: <Siren className="size-4" />, action: { label: "Lihat", onClick: () => setDetail(p.id) } });
  });
  useSocketEvent<PayloadRealtime>(bolehLihat ? "unit:RRT" : null, "rrt:update", () => qc.invalidateQueries({ queryKey: ["rrt"] }));

  return (
    <>
      <PageHeader
        title="RRT / Code Blue"
        description="Tim reaksi cepat: aktivasi otomatis dari NEWS2 ≥ 7 atau manual, respons tim, dan luaran."
        actions={
          bolehAktifkan && (
            <Button variant="danger" icon={<Siren />} onClick={() => setAktivasi(true)}>
              Aktifkan RRT / Code Blue
            </Button>
          )
        }
      />
      <PenandaAlatBantu fitur="RRT" varian="kotak" className="mb-4" />
      <Tabs
        value={url.tab}
        onValueChange={(t) => setUrl({ tab: t })}
        items={[
          { value: "papan", label: "Papan aktivasi", icon: <BellRing /> },
          { value: "log", label: "Log aktivasi", icon: <ClipboardList /> },
          { value: "laporan", label: "Laporan respons", icon: <Activity /> },
        ]}
      >
        <TabPanel value="papan">
          <Papan onDetail={setDetail} />
        </TabPanel>
        <TabPanel value="log">
          <LogAktivasi onDetail={setDetail} aktif={url.tab === "log"} />
        </TabPanel>
        <TabPanel value="laporan">
          <Laporan onDetail={setDetail} aktif={url.tab === "laporan"} />
        </TabPanel>
      </Tabs>
      <AktivasiRrtDialog open={aktivasi} onOpenChange={setAktivasi} onDibuat={setDetail} />
      <DetailRrt id={detail} onClose={() => setDetail(null)} />
    </>
  );
}

// =============================================================================
// PAPAN
// =============================================================================
function Papan({ onDetail }: { onDetail: (id: number) => void }) {
  const { data, isLoading, error, refetch, isFetching } = useRrtAktif();
  const now = useSekarang(Boolean(data?.length));
  const rows = data ?? [];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Aktivasi berjalan" value={rows.length} icon={<BellRing />} tone={rows.length ? "danger" : "success"} />
        <StatCard label="Code Blue" value={rows.filter((r) => r.jenis === "CODE_BLUE").length} icon={<Siren />} tone="danger" />
        <StatCard label="Menunggu tim" value={rows.filter((r) => r.status === "AKTIF").length} icon={<Timer />} tone="warning" />
        <StatCard label="Tim di lokasi" value={rows.filter((r) => r.status === "TIBA").length} icon={<Users />} tone="info" />
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Papan diperbarui otomatis (realtime & setiap 15 detik). Code Blue diurutkan paling atas.</p>
        <Button variant="outline" size="sm" icon={<RefreshCw />} loading={isFetching} onClick={() => refetch()}>
          Muat ulang
        </Button>
      </div>
      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-56" />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : !rows.length ? (
        <EmptyState icon={<HeartPulse />} title="Tidak ada aktivasi berjalan" description="Aktivasi baru akan muncul di sini dan sebagai notifikasi." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((a) => (
            <KartuAktivasi key={a.id} a={a} now={now} onDetail={() => onDetail(a.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

function KartuAktivasi({ a, now, onDetail }: { a: AktivasiRrt; now: number; onDetail: () => void }) {
  const cb = a.jenis === "CODE_BLUE";
  const lama = detikSejak(a.diaktifkan_at, now);
  const s = STATUS_RRT[a.status];
  return (
    <Card className={cn("border-2", cb ? "border-danger/60" : a.status === "AKTIF" ? "border-warning/60" : "border-border")}>
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={cb ? "danger" : "warning"}>
            {cb ? <Siren className="size-3" /> : <HeartPulse className="size-3" />} {LABEL_JENIS[a.jenis]}
          </Badge>
          <Badge tone={s.tone} dot>
            {s.label}
          </Badge>
          {a.pemicu === "NEWS2" && <Badge tone="info">NEWS2 {a.skor_news2 ?? ""} otomatis</Badge>}
        </div>
        <span className={cn("tabular text-sm font-bold", a.status === "AKTIF" && lama > 300 ? "text-danger" : "text-muted")} title="Sejak aktivasi">
          {lamaDetik(lama)}
        </span>
      </div>
      <button type="button" onClick={onDetail} className="block w-full text-left">
        <p className="text-lg font-extrabold leading-tight">{lokasiRrt(a)}</p>
        <p className="text-sm">
          {a.pasien_nama ? (
            <>
              <span className="font-semibold">{a.pasien_nama}</span>
              <span className="text-muted">
                {a.no_rm ? ` · RM ${a.no_rm}` : ""}
                {a.tanggal_lahir ? ` · ${umur(a.tanggal_lahir)}` : ""}
                {a.jenis_kelamin ? ` · ${a.jenis_kelamin}` : ""}
              </span>
            </>
          ) : (
            <span className="text-muted">Bukan pasien terdaftar</span>
          )}
        </p>
        {a.keterangan && <p className="mt-1 line-clamp-3 text-sm text-muted">{a.keterangan}</p>}
        <p className="mt-2 text-xs text-muted">
          {a.no_aktivasi} · diaktifkan {tanggalJam(a.diaktifkan_at)} oleh {a.diaktifkan_nama ?? "sistem (NEWS2)"}
          {a.diterima_at ? ` · diterima ${a.diterima_nama ?? ""} (${lamaDetik(a.detik_terima)})` : ""}
          {a.tiba_at ? ` · tiba (${lamaDetik(a.detik_tiba)})` : ""}
        </p>
      </button>
      <div className="mt-3 border-t border-border pt-3">
        <AksiRrt a={a} />
      </div>
    </Card>
  );
}

// =============================================================================
// LOG
// =============================================================================
const kolomLog = (now: number): Column<AktivasiRrt>[] => [
  { key: "waktu", header: "Diaktifkan", cell: (a) => <span className="tabular whitespace-nowrap">{tanggalJam(a.diaktifkan_at)}</span> },
  {
    key: "jenis",
    header: "Jenis",
    cell: (a) => (
      <div className="flex flex-col items-start gap-1">
        <Badge tone={a.jenis === "CODE_BLUE" ? "danger" : "warning"}>{LABEL_JENIS[a.jenis]}</Badge>
        <span className="text-xs text-muted">{a.pemicu === "NEWS2" ? `NEWS2 ${a.skor_news2 ?? ""}` : "Manual"}</span>
      </div>
    ),
  },
  {
    key: "lokasi",
    header: "Lokasi / pasien",
    cell: (a) => (
      <div className="min-w-0">
        <p className="font-semibold">{lokasiRrt(a)}</p>
        <p className="text-xs text-muted">{a.pasien_nama ? `${a.pasien_nama}${a.no_rm ? ` · RM ${a.no_rm}` : ""}` : "Bukan pasien terdaftar"}</p>
      </div>
    ),
  },
  {
    key: "status",
    header: "Status",
    cell: (a) => (
      <Badge tone={STATUS_RRT[a.status].tone} dot>
        {STATUS_RRT[a.status].label}
      </Badge>
    ),
  },
  {
    key: "respons",
    header: "Tim tiba",
    align: "right",
    cell: (a) =>
      a.detik_tiba !== null ? (
        <span className={cn("tabular", a.detik_tiba > 300 && "font-semibold text-danger")}>{lamaDetik(a.detik_tiba)}</span>
      ) : a.status === "AKTIF" || a.status === "DITERIMA" ? (
        <span className="tabular text-warning">{lamaDetik(detikSejak(a.diaktifkan_at, now))}…</span>
      ) : (
        "-"
      ),
  },
  { key: "hasil", header: "Luaran", hideOnMobile: true, cell: (a) => (a.hasil ? LABEL_HASIL[a.hasil] : a.status === "BATAL" ? <span className="text-muted">{a.alasan_batal}</span> : "-") },
];

const kolomEkspor = [
  { key: "no_aktivasi", header: "No. aktivasi" },
  { key: "jenis_label", header: "Jenis" },
  { key: "pemicu", header: "Pemicu" },
  { key: "skor_news2", header: "NEWS2", format: "number" as const },
  { key: "diaktifkan_at", header: "Diaktifkan" },
  { key: "lokasi_label", header: "Lokasi" },
  { key: "no_rm", header: "No. RM" },
  { key: "pasien_nama", header: "Pasien" },
  { key: "status_label", header: "Status" },
  { key: "menit_terima", header: "Diterima (mnt)", format: "number" as const },
  { key: "menit_tiba", header: "Tim tiba (mnt)", format: "number" as const },
  { key: "selesai_at", header: "Selesai" },
  { key: "hasil_label", header: "Luaran" },
  { key: "tim", header: "Anggota tim" },
  { key: "tindakan", header: "Tindakan" },
  { key: "alasan_batal", header: "Alasan batal" },
];
const barisEkspor = (rows: AktivasiRrt[]) =>
  rows.map((a) => ({
    ...a,
    jenis_label: LABEL_JENIS[a.jenis],
    lokasi_label: lokasiRrt(a),
    status_label: STATUS_RRT[a.status].label,
    menit_terima: a.detik_terima === null ? null : Math.round(a.detik_terima / 6) / 10,
    menit_tiba: a.detik_tiba === null ? null : Math.round(a.detik_tiba / 6) / 10,
    hasil_label: a.hasil ? LABEL_HASIL[a.hasil] : "",
    tim: (a.anggota_tim ?? []).join(", "),
  }));

function LogAktivasi({ onDetail, aktif }: { onDetail: (id: number) => void; aktif: boolean }) {
  const [f, setF] = useState(() => ({ dari: hariLalu(30), sampai: toInputDate(), status: "", jenis: "" }));
  const { data, isLoading, error, refetch } = useRrtLog(f, aktif);
  const now = useSekarang(aktif);
  return (
    <Card padded={false}>
      <div className="grid grid-cols-2 gap-3 border-b border-border p-4 md:grid-cols-5">
        <Field label="Dari">
          <Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} />
        </Field>
        <Field label="Sampai">
          <Input type="date" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} />
        </Field>
        <Field label="Jenis">
          <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value })} options={[{ value: "", label: "Semua" }, { value: "RRT", label: "RRT" }, { value: "CODE_BLUE", label: "Code Blue" }]} />
        </Field>
        <Field label="Status">
          <Select
            value={f.status}
            onChange={(e) => setF({ ...f, status: e.target.value })}
            options={[
              { value: "", label: "Semua" },
              { value: "AKTIF,DITERIMA,TIBA", label: "Berjalan" },
              ...Object.entries(STATUS_RRT).map(([value, s]) => ({ value, label: s.label })),
            ]}
          />
        </Field>
        <div className="flex items-end">
          <ExportMenu
            modul="rrt-log"
            disabled={!data?.length}
            sheets={() => [{ name: "Log RRT", title: "Log Aktivasi RRT / Code Blue", subtitle: `Periode ${tanggal(f.dari)} – ${tanggal(f.sampai)}`, tanpaTotal: true, columns: kolomEkspor, rows: barisEkspor(data ?? []) }]}
          />
        </div>
      </div>
      <DataTable
        columns={kolomLog(now)}
        rows={data}
        rowKey={(a) => a.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        onRowClick={(a) => onDetail(a.id)}
        empty="Tidak ada aktivasi pada periode ini"
      />
    </Card>
  );
}

// =============================================================================
// LAPORAN
// =============================================================================
function Laporan({ onDetail, aktif }: { onDetail: (id: number) => void; aktif: boolean }) {
  const [f, setF] = useState(() => ({ dari: hariLalu(30), sampai: toInputDate() }));
  const salah = f.dari && f.sampai && f.sampai < f.dari;
  const { data, isLoading, error, refetch } = useRrtLaporan(f.dari, f.sampai, aktif && !salah);
  const now = useSekarang(false);
  const r = data?.ringkasan;
  const perHasil = Object.entries(r?.per_hasil ?? {}).sort((x, y) => (y[1] ?? 0) - (x[1] ?? 0));
  const totalHasil = perHasil.reduce((s, [, n]) => s + (n ?? 0), 0);
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari" error={salah ? "Tanggal akhir sebelum tanggal awal" : undefined}>
            <Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} />
          </Field>
          <Field label="Sampai">
            <Input type="date" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} />
          </Field>
          <ExportMenu
            modul="rrt-log"
            disabled={!data}
            sheets={() =>
              data
                ? [
                    {
                      name: "Ringkasan",
                      title: "Laporan Respons RRT / Code Blue",
                      subtitle: `Periode ${tanggal(f.dari)} – ${tanggal(f.sampai)}`,
                      tanpaTotal: true,
                      columns: [
                        { key: "k", header: "Indikator" },
                        { key: "v", header: "Nilai" },
                      ],
                      rows: [
                        { k: "Total aktivasi", v: data.ringkasan.total },
                        { k: "RRT (sah)", v: data.ringkasan.rrt },
                        { k: "Code Blue (sah)", v: data.ringkasan.code_blue },
                        { k: "Otomatis dari NEWS2", v: data.ringkasan.otomatis_news2 },
                        { k: "Dibatalkan", v: data.ringkasan.batal },
                        { k: "Median waktu diterima (menit)", v: data.ringkasan.median_menit_terima },
                        { k: "Median waktu tim tiba (menit)", v: data.ringkasan.median_menit_tiba },
                        { k: "% tim tiba ≤ 5 menit", v: data.ringkasan.persen_tiba_5_menit },
                        ...Object.entries(data.ringkasan.per_hasil).map(([k, v]) => ({ k: `Luaran: ${LABEL_HASIL[k as HasilRrt] ?? k}`, v })),
                      ],
                    },
                    { name: "Daftar", title: "Daftar Aktivasi", tanpaTotal: true, columns: kolomEkspor, rows: barisEkspor(data.daftar) },
                  ]
                : []
            }
          />
        </div>
      </Card>
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : r ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Total aktivasi" value={r.total} icon={<BellRing />} hint={`${r.batal} dibatalkan`} />
            <StatCard label="RRT / Code Blue" value={`${r.rrt} / ${r.code_blue}`} icon={<Siren />} tone="danger" hint={`${r.otomatis_news2} otomatis dari NEWS2`} />
            <StatCard label="Median waktu tim tiba" value={menit(r.median_menit_tiba)} icon={<Timer />} tone="info" hint={`Median diterima ${menit(r.median_menit_terima)}`} />
            <StatCard
              label="Tim tiba ≤ 5 menit"
              value={r.persen_tiba_5_menit === null ? "-" : `${angka(r.persen_tiba_5_menit, 1)}%`}
              icon={<Users />}
              tone={r.persen_tiba_5_menit === null ? "primary" : r.persen_tiba_5_menit >= 80 ? "success" : "warning"}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Card>
              <CardHeader title="Luaran" description="Aktivasi yang selesai (tidak termasuk dibatalkan)." />
              {perHasil.length ? (
                <ul className="space-y-2">
                  {perHasil.map(([k, n]) => (
                    <li key={k}>
                      <div className="flex justify-between text-sm">
                        <span>{LABEL_HASIL[k as HasilRrt] ?? k}</span>
                        <span className="tabular font-semibold">{n}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-surface-2">
                        <div className={cn("h-full rounded-full", k === "MENINGGAL" ? "bg-danger" : "bg-primary-600")} style={{ width: `${((n ?? 0) / Math.max(1, totalHasil)) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-6 text-center text-sm text-subtle">Belum ada aktivasi yang selesai</p>
              )}
            </Card>
            <Card padded={false}>
              <DataTable columns={kolomLog(now)} rows={data?.daftar} rowKey={(a) => a.id} onRowClick={(a) => onDetail(a.id)} empty="Tidak ada aktivasi pada periode ini" />
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}

// =============================================================================
// DETAIL
// =============================================================================
function DetailRrt({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { data: a, isLoading, error, refetch } = useRrt(id);
  return (
    <Drawer
      open={Boolean(id)}
      onOpenChange={(o) => !o && onClose()}
      title={a ? `${LABEL_JENIS[a.jenis]} ${a.no_aktivasi}` : "Aktivasi RRT"}
      description={a ? lokasiRrt(a) : undefined}
      footer={
        a && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              <Button variant="outline" size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/rrt/${a.id}`, "_blank", "noopener")}>
                Cetak
              </Button>
              {a.kunjungan_id && (
                <Button variant="outline" size="sm" icon={<FileText />} onClick={() => window.open(`/kunjungan/${a.kunjungan_id}`, "_blank", "noopener")}>
                  Rekam medis
                </Button>
              )}
            </div>
            <AksiRrt a={a} />
          </div>
        )
      }
    >
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : a ? (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={a.jenis === "CODE_BLUE" ? "danger" : "warning"}>{LABEL_JENIS[a.jenis]}</Badge>
            <Badge tone={STATUS_RRT[a.status].tone} dot>
              {STATUS_RRT[a.status].label}
            </Badge>
            <Badge tone="info">{a.pemicu === "NEWS2" ? `Otomatis NEWS2 ${a.skor_news2 ?? ""}` : "Aktivasi manual"}</Badge>
          </div>
          <DescList
            items={[
              { label: "Pasien", value: a.pasien_nama ? `${a.pasien_nama}${a.no_rm ? ` · RM ${a.no_rm}` : ""}${a.jenis_kelamin ? ` · ${jenisKelamin(a.jenis_kelamin)}` : ""}${a.tanggal_lahir ? ` · ${umur(a.tanggal_lahir)}` : ""}` : "Bukan pasien terdaftar" },
              { label: "No. registrasi", value: a.no_registrasi },
              { label: "Lokasi", value: lokasiRrt(a) },
              { label: "DPJP", value: a.dpjp_nama || null },
              { label: "Skor NEWS2", value: a.skor_news2 },
              { label: "Keterangan", value: a.keterangan },
            ]}
          />
          <div>
            <p className="mb-2 text-sm font-bold">Kronologi respons</p>
            <ol className="relative space-y-3 border-l-2 border-border pl-4 text-sm">
              {[
                { label: "Diaktifkan", w: a.diaktifkan_at, oleh: a.diaktifkan_nama ?? "Sistem (NEWS2)", lama: null as number | null },
                { label: "Diterima tim", w: a.diterima_at, oleh: a.diterima_nama, lama: a.detik_terima },
                { label: "Tim tiba di lokasi", w: a.tiba_at, oleh: null, lama: a.detik_tiba },
                { label: a.status === "BATAL" ? "Dibatalkan" : "Selesai", w: a.selesai_at, oleh: a.diselesaikan_nama, lama: null },
              ].map((t) => (
                <li key={t.label} className="relative">
                  <span className={cn("absolute -left-[23px] top-1 size-3 rounded-full border-2 border-surface", t.w ? "bg-primary-600" : "bg-border-strong")} />
                  <p className="font-semibold">{t.label}</p>
                  <p className="text-muted">
                    {t.w ? tanggalJam(t.w) : "Belum"}
                    {t.oleh ? ` · ${t.oleh}` : ""}
                    {t.lama !== null && t.lama !== undefined ? ` · ${lamaDetik(t.lama)} sejak aktivasi` : ""}
                  </p>
                </li>
              ))}
            </ol>
          </div>
          {(a.status === "SELESAI" || a.status === "BATAL") && (
            <DescList
              cols={1}
              items={[
                { label: "Luaran", value: a.hasil ? LABEL_HASIL[a.hasil] : null },
                { label: "Anggota tim", value: a.anggota_tim?.length ? a.anggota_tim.join(", ") : null },
                { label: "Tindakan", value: a.tindakan ? <span className="whitespace-pre-line">{a.tindakan}</span> : null },
                { label: "Catatan", value: a.catatan },
                { label: "Alasan batal", value: a.alasan_batal },
              ]}
            />
          )}
        </div>
      ) : null}
    </Drawer>
  );
}
