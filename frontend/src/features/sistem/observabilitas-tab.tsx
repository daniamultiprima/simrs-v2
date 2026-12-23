"use client";

/**
 * KESEHATAN SISTEM (N2-33) — kesiapan DB & realtime, antrean integrasi (SATUSEHAT, BPJS, notifikasi,
 * HL7, SIEM), pekerja latar lintas instans, latensi/galat HTTP per rute, pool DB, alert aktif &
 * riwayat, serta ambang alert. Data dari /api/v1/observabilitas (izin sistem.kelola), segar tiap 30 dtk.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Activity, AlertTriangle, BellRing, Cpu, Database, Gauge, RefreshCw, Server, Workflow } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { angka, tanggalJam, relatif } from "@/lib/format";
import { toastGagal } from "@/lib/umpan-balik";
import { Card, CardHeader, StatCard } from "@/components/ui/card";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Field, FormGrid } from "@/components/ui/field";
import { Select, Switch } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import {
  useEvaluasiAlert,
  useRingkasanObservabilitas,
  useRiwayatAlert,
  useSimpanAmbang,
  type Ambang,
  type AlertObs,
  type Antrean,
  type Pekerja,
  type RuteHttp,
} from "./observabilitas-api";

function durasi(detik: number | null | undefined) {
  if (detik == null) return "-";
  const d = Math.max(0, Math.round(detik));
  if (d < 60) return `${d} dtk`;
  if (d < 3600) return `${Math.floor(d / 60)} mnt`;
  if (d < 86400) return `${Math.floor(d / 3600)} jam ${Math.floor((d % 3600) / 60)} mnt`;
  return `${Math.floor(d / 86400)} hr ${Math.floor((d % 86400) / 3600)} jam`;
}

const STATUS_PEKERJA: Record<Pekerja["status"], { label: string; tone: Tone }> = {
  SEHAT: { label: "Sehat", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
  TERLAMBAT: { label: "Terlambat", tone: "warning" },
  BELUM: { label: "Belum berjalan", tone: "neutral" },
};

/** Batas ambang (menit) per antrean dari pengaturan. */
const ambangAntrean = (a: Ambang, kode: string): number | null => {
  const v = (a as unknown as Record<string, unknown>)[`${kode}_menit`];
  return typeof v === "number" ? v : null;
};

export function ObservabilitasTab() {
  const { data, isLoading, error, refetch, isFetching } = useRingkasanObservabilitas(true);
  const evaluasi = useEvaluasiAlert();

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} error={error} />;

  const kesiapan = { siap: { label: "Siap", tone: "success" }, terganggu: { label: "Terganggu", tone: "warning" }, tidak_siap: { label: "Tidak siap", tone: "danger" } } as const;
  const ks = kesiapan[data.kesiapan.status] ?? kesiapan.tidak_siap;
  const jalankanEvaluasi = async () => {
    try {
      const r = await evaluasi.mutateAsync();
      if (r.dilewati) toast.info(r.alasan ?? "Evaluasi dilewati");
      else if (r.galat) toast.error(`Evaluasi gagal: ${r.galat}`);
      else toast.success(`Evaluasi selesai — ${r.total_aktif ?? 0} alert aktif (${r.baru ?? 0} baru, ${r.pulih ?? 0} pulih)`);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">
          Instans <span className="font-mono text-xs">{data.instans}</span> · diperbarui otomatis tiap 30 detik
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" icon={<RefreshCw />} loading={isFetching} onClick={() => void refetch()}>
            Muat ulang
          </Button>
          <Button size="sm" icon={<BellRing />} loading={evaluasi.isPending} onClick={jalankanEvaluasi}>
            Evaluasi alert sekarang
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Kesiapan"
          value={ks.label}
          hint={`DB ${data.kesiapan.cek.database.ok ? `${data.kesiapan.cek.database.ms} ms` : (data.kesiapan.cek.database.galat ?? "gagal")} · realtime ${data.kesiapan.cek.realtime.adapter}${data.kesiapan.cek.realtime.ok ? "" : " (terputus)"}`}
          icon={<Activity />}
          tone={ks.tone}
        />
        <StatCard label="Alert aktif" value={angka(data.alert.length)} hint={data.ambang.aktif ? "Dievaluasi tiap 5 menit" : "Alert dinonaktifkan"} icon={<AlertTriangle />} tone={data.alert.length ? "danger" : "success"} />
        <StatCard
          label="Pool database"
          value={`${data.pool.total ?? "-"}/${data.pool.batas}`}
          hint={`Bebas ${data.pool.bebas ?? "-"} · menunggu ${data.pool.antre ?? "-"} · transaksi ${data.pool.transaksi_aktif}/${data.pool.transaksi_maks} (antre ${data.pool.transaksi_antre})`}
          icon={<Database />}
          tone={(data.pool.antre ?? 0) > 0 || data.pool.transaksi_antre > 0 ? "warning" : "info"}
        />
        <StatCard label="Proses API" value={`${angka(data.proses.rss_mb)} MB`} hint={`Node ${data.proses.node} · aktif ${durasi(data.proses.uptime_detik)}`} icon={<Cpu />} tone="accent" />
      </div>

      {data.alert.length > 0 && (
        <div className="space-y-2">
          {data.alert.map((a) => (
            <Alert key={a.id} tone={a.tingkat === "KRITIS" ? "danger" : "warning"} title={`${a.judul} · sejak ${relatif(a.mulai_at)}`}>
              {a.pesan}
            </Alert>
          ))}
        </div>
      )}

      <Card padded={false}>
        <div className="p-5 pb-3">
          <CardHeader title="Antrean integrasi" description="Umur tertua = item yang sudah jatuh tempo tetapi belum diproses (ukuran macet). Alert hanya untuk integrasi yang aktif." icon={<Workflow />} />
        </div>
        <DataTable<Antrean>
          rows={data.antrean}
          rowKey={(r) => r.kode}
          columns={[
            { key: "label", header: "Antrean", cell: (r) => <span className="font-semibold">{r.label}</span> },
            {
              key: "integrasi",
              header: "Integrasi",
              cell: (r) => (r.integrasi_aktif ? <Badge tone="success">Aktif</Badge> : <Badge>Nonaktif</Badge>),
            },
            { key: "tertunda", header: "Tertunda", className: "text-right tabular", cell: (r) => (r.tersedia ? angka(r.tertunda ?? 0) : "-") },
            {
              key: "tertua",
              header: "Umur tertua",
              cell: (r) => {
                if (!r.tersedia) return <span className="text-subtle">{r.galat}</span>;
                const batas = ambangAntrean(data.ambang, r.kode);
                const lewat = r.integrasi_aktif && batas != null && (r.tertua_detik ?? 0) >= batas * 60;
                return <span className={lewat ? "font-semibold text-danger" : undefined}>{r.tertua_detik ? durasi(r.tertua_detik) : "—"}</span>;
              },
            },
            { key: "gagal", header: "Gagal 24 jam", className: "text-right tabular", cell: (r) => (r.tersedia ? angka(r.gagal_24j ?? 0) : "-") },
          ]}
        />
      </Card>

      <Card padded={false}>
        <div className="p-5 pb-3">
          <CardHeader title="Pekerja latar" description="Status lintas instans (instans mana pun yang memegang kunci menjalankan putaran). Terlambat = tidak selesai dalam beberapa kali jadwalnya." icon={<Server />} />
        </div>
        <DataTable<Pekerja>
          rows={data.pekerja}
          rowKey={(r) => r.nama}
          columns={[
            { key: "nama", header: "Pekerja", cell: (r) => <span className="font-mono text-xs">{r.nama}</span> },
            { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_PEKERJA[r.status].tone}>{STATUS_PEKERJA[r.status].label}</Badge> },
            { key: "jadwal", header: "Jadwal", cell: (r) => (r.interval_detik ? `tiap ${durasi(r.interval_detik)}` : "sekali") },
            { key: "sukses", header: "Sukses terakhir", className: "whitespace-nowrap", cell: (r) => (r.terakhir_sukses ? tanggalJam(r.terakhir_sukses) : "-") },
            { key: "durasi", header: "Durasi", className: "text-right tabular", cell: (r) => (r.durasi_ms != null ? `${angka(r.durasi_ms)} ms` : "-") },
            {
              key: "galat",
              header: "Galat terakhir",
              cell: (r) =>
                r.gagal_beruntun > 0 ? (
                  <span className="text-xs text-danger [overflow-wrap:anywhere]">
                    {r.gagal_beruntun}× · {r.galat_terakhir}
                  </span>
                ) : (
                  <span className="text-subtle">—</span>
                ),
            },
            { key: "instans", header: "Instans", cell: (r) => <span className="font-mono text-[11px] text-muted">{r.instans ?? "-"}</span> },
          ]}
        />
      </Card>

      <Card padded={false}>
        <div className="p-5 pb-3">
          <CardHeader
            title="Rute HTTP (instans ini, sejak start)"
            description={`${angka(data.http.total)} request · ${angka(data.http.galat_5xx)} galat server (5xx). Urut galat 5xx lalu rata-rata latensi.`}
            icon={<Gauge />}
          />
        </div>
        <DataTable<RuteHttp>
          rows={data.http.rute}
          rowKey={(r) => `${r.method} ${r.route}`}
          empty={<p className="py-8 text-center text-sm text-muted">Belum ada request tercatat.</p>}
          columns={[
            {
              key: "rute",
              header: "Rute",
              cell: (r) => (
                <span className="font-mono text-xs [overflow-wrap:anywhere]">
                  {r.method} {r.route}
                </span>
              ),
            },
            { key: "total", header: "Request", className: "text-right tabular", cell: (r) => angka(r.total) },
            { key: "5xx", header: "5xx", className: "text-right tabular", cell: (r) => <span className={r.galat_5xx ? "font-semibold text-danger" : undefined}>{angka(r.galat_5xx)}</span> },
            { key: "4xx", header: "4xx", className: "text-right tabular", cell: (r) => angka(r.galat_4xx) },
            { key: "rata", header: "Rata-rata", className: "text-right tabular", cell: (r) => (r.rata_ms != null ? `${angka(r.rata_ms)} ms` : "-") },
            { key: "p95", header: "p95 ≤", className: "text-right tabular", cell: (r) => (r.p95_ms_maks != null ? `${angka(r.p95_ms_maks)} ms` : "-") },
          ]}
        />
      </Card>

      <AmbangCard ambang={data.ambang} />

      <RiwayatAlertCard />

      <Alert tone={data.metrik_aktif ? "info" : "warning"} title={data.metrik_aktif ? "Endpoint metrik Prometheus aktif" : "Endpoint metrik Prometheus belum aktif"}>
        {data.metrik_aktif
          ? "GET /metrics di port backend, dilindungi token (METRICS_TOKEN) dan/atau daftar IP (METRICS_IZIN_IP). Cek kesiapan: GET /health/ready."
          : "Isi METRICS_TOKEN (≥ 24 karakter acak) dan/atau METRICS_IZIN_IP di .env backend lalu mulai ulang server untuk mengaktifkan GET /metrics (lihat docs/OBSERVABILITAS.md)."}
      </Alert>
    </div>
  );
}

const RENTANG: { key: keyof Ambang; label: string; min: number; max: number; unit: string }[] = [
  { key: "satusehat_menit", label: "Antrean SATUSEHAT macet", min: 5, max: 1440, unit: "menit" },
  { key: "bpjs_antrean_menit", label: "Antrean BPJS (TaskID) macet", min: 5, max: 1440, unit: "menit" },
  { key: "notifikasi_menit", label: "Antrean notifikasi macet", min: 5, max: 1440, unit: "menit" },
  { key: "hl7_keluar_menit", label: "Antrean HL7 keluar macet", min: 5, max: 1440, unit: "menit" },
  { key: "siem_menit", label: "Antrean SIEM macet", min: 5, max: 1440, unit: "menit" },
  { key: "gagal_24j_maks", label: "Item gagal per antrean (24 jam)", min: 1, max: 100000, unit: "item" },
  { key: "pekerja_gagal_beruntun", label: "Pekerja gagal berturut-turut", min: 1, max: 100, unit: "kali" },
  { key: "pekerja_kelipatan_interval", label: "Pekerja terlambat setelah", min: 2, max: 50, unit: "× jadwal" },
  { key: "ulang_jam", label: "Ulangi notifikasi alert aktif tiap", min: 1, max: 168, unit: "jam" },
];

function AmbangCard({ ambang }: { ambang: Ambang }) {
  const simpan = useSimpanAmbang();
  const [draft, setDraft] = useState<Ambang>(ambang);
  const [dasar, setDasar] = useState<Ambang>(ambang);
  // Data server berubah (admin lain menyimpan) & draf belum disentuh → ikuti nilai terbaru.
  if (JSON.stringify(dasar) !== JSON.stringify(ambang) && JSON.stringify(draft) === JSON.stringify(dasar)) {
    setDasar(ambang);
    setDraft(ambang);
  }
  const dirty = JSON.stringify(draft) !== JSON.stringify(dasar);
  const galat: Partial<Record<keyof Ambang, string>> = {};
  for (const r of RENTANG) {
    const v = draft[r.key] as number;
    if (!Number.isInteger(v) || v < r.min || v > r.max) galat[r.key] = `Rentang ${r.min}–${r.max}`;
  }
  const valid = Object.keys(galat).length === 0;

  const onSimpan = async () => {
    if (!valid) return void toast.error("Ada nilai di luar rentang — periksa kolom bertanda merah");
    try {
      const res = await simpan.mutateAsync({ nilai: draft, dasar });
      setDasar(res);
      setDraft(res);
      toast.success("Ambang alert disimpan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Ambang alert"
        description="Alert dikirim ke pemegang izin Konsol (toast realtime) dan ke email mereka bila integrasi SMTP aktif — saat muncul, naik tingkat (≥ 3× ambang = KRITIS), diulang berkala, dan saat pulih."
        icon={<BellRing />}
      />
      <div className="mb-4 flex flex-wrap gap-6">
        <Switch checked={draft.aktif} onChange={(v) => setDraft({ ...draft, aktif: v })} label="Alert otomatis aktif" />
        <Switch checked={draft.email_admin} onChange={(v) => setDraft({ ...draft, email_admin: v })} label="Kirim juga lewat email" />
      </div>
      <FormGrid cols={3}>
        {RENTANG.map((r) => (
          <Field key={r.key} label={r.label} error={galat[r.key]} hint={galat[r.key] ? undefined : `Rentang ${r.min}–${r.max}`}>
            <AngkaInput
              bulat
              value={Number.isFinite(draft[r.key] as number) ? (draft[r.key] as number) : ""}
              onChange={(v) => setDraft({ ...draft, [r.key]: v === "" ? NaN : v })}
              trailing={r.unit}
              invalid={!!galat[r.key]}
            />
          </Field>
        ))}
      </FormGrid>
      {dirty && (
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setDraft(dasar)} disabled={simpan.isPending}>
            Batalkan
          </Button>
          <Button onClick={onSimpan} loading={simpan.isPending} disabled={!valid}>
            Simpan ambang
          </Button>
        </div>
      )}
    </Card>
  );
}

function RiwayatAlertCard() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading, error, refetch } = useRiwayatAlert({ status: status || undefined, page });
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end justify-between gap-3 p-5 pb-3">
        <CardHeader title="Riwayat alert" icon={<AlertTriangle />} className="mb-0" />
        <Select
          className="w-44"
          aria-label="Filter status alert"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: "Semua status" },
            { value: "AKTIF", label: "Aktif" },
            { value: "PULIH", label: "Pulih" },
          ]}
        />
      </div>
      <DataTable<AlertObs>
        rows={data?.data}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        empty={<p className="py-8 text-center text-sm text-muted">Belum ada alert.</p>}
        columns={[
          { key: "mulai", header: "Mulai", className: "whitespace-nowrap", cell: (r) => tanggalJam(r.mulai_at) },
          { key: "tingkat", header: "Tingkat", cell: (r) => <Badge tone={r.tingkat === "KRITIS" ? "danger" : "warning"}>{r.tingkat === "KRITIS" ? "Kritis" : "Peringatan"}</Badge> },
          {
            key: "judul",
            header: "Alert",
            cell: (r) => (
              <div className="min-w-0">
                <p className="font-semibold">{r.judul}</p>
                <p className="text-xs text-muted [overflow-wrap:anywhere]">{r.pesan}</p>
              </div>
            ),
          },
          {
            key: "status",
            header: "Status",
            className: "whitespace-nowrap",
            cell: (r) => (r.status === "PULIH" ? <Badge tone="success">Pulih {r.pulih_at ? tanggalJam(r.pulih_at) : ""}</Badge> : <Badge tone="danger">Aktif</Badge>),
          },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={setPage} className="p-4" />
    </Card>
  );
}
