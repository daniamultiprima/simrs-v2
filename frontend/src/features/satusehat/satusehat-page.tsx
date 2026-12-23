"use client";

/**
 * DASHBOARD SATUSEHAT — kepatuhan Permenkes 24/2022 (RME terintegrasi SATUSEHAT).
 *
 * Tab:
 *  - Ringkasan  : % kunjungan terkirim per hari & per unit
 *  - Antrean    : status kirim per kunjungan & fase, kirim ulang data gagal
 *  - Prasyarat  : checklist kesiapan data (Location, IHS, KFA, LOINC)
 *  - Mapping    : pemetaan Location, kode KFA obat, kode LOINC lab/radiologi
 *  - Sinkron IHS: cari IHS Number pasien & IHS Practitioner nakes dari NIK
 */
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, CloudUpload, Play, RefreshCw, Settings2, Users } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam, tanggalSingkat, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { Meter } from "@/features/dashboard/charts-dasar";
import { TrendChart } from "@/features/dashboard/charts-lazy";
import { FASE_LABEL, STATUS_ANTRIAN, useAntrian, usePrasyarat, useRingkasan, useSsMutation, type AntrianRow, type Fase, type StatusAntrian } from "./api";
import { MappingPanel } from "./mapping-panel";
import { TerminologiPanel } from "./terminologi-panel";

/** Tanggal (YYYY-MM-DD) n hari yang lalu — untuk nilai awal filter periode. */
const hariLalu = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));

function StatusIntegrasi() {
  const { data } = usePrasyarat();
  const { can } = useAuth();
  if (!data) return null;
  const i = data.integrasi;
  return (
    <Alert tone={i.aktif ? "success" : "warning"} title={i.aktif ? `Integrasi SATUSEHAT aktif (${i.mode === "PROD" ? "Production" : "Staging/Dev"})` : "Integrasi SATUSEHAT belum aktif"}>
      {i.aktif ? (
        <>
          Organization ID: <b>{i.organization_id ?? "-"}</b>. Encounter dikirim saat pendaftaran & diperbarui saat dilayani; data klinis dikirim setelah pasien pulang (worker tiap 2 menit).
          {i.koordinat_lengkap === false && <> Koordinat RS (latitude/longitude) belum diisi — wajib untuk membuat Location.</>}
        </>
      ) : (
        <>
          Super Admin perlu mengisi Client ID, Client Secret & Organization ID.{" "}
          {can("sistem.integrasi") && (
            <Link href="/sistem?tab=integrasi" className="font-semibold underline">
              Buka Konsol Sistem → Integrasi
            </Link>
          )}
        </>
      )}
    </Alert>
  );
}

function RingkasanTab() {
  const today = toInputDate();
  const twoWeeks = hariLalu(13);
  const [s, set] = useUrlState({ dari: twoWeeks, sampai: today });
  const { data, isLoading, error, refetch } = useRingkasan(s.dari, s.sampai);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Dari">
          <Input type="date" value={s.dari} max={s.sampai} onChange={(e) => set({ dari: e.target.value })} />
        </Field>
        <Field label="Sampai">
          <Input type="date" value={s.sampai} min={s.dari} max={today} onChange={(e) => set({ sampai: e.target.value })} />
        </Field>
      </div>
      {isLoading ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Kunjungan selesai" value={angka(data.total_selesai)} icon={<Users />} />
            <StatCard label="Terkirim ke SATUSEHAT" value={angka(data.total_terkirim)} icon={<CloudUpload />} tone="success" />
            <StatCard
              label="Tingkat kepatuhan"
              value={data.persen === null ? "-" : `${angka(data.persen, 1)}%`}
              hint="Kunjungan yang Encounter-nya berhasil terkirim"
              icon={<CheckCircle2 />}
              tone={data.persen !== null && data.persen < 80 ? "warning" : "success"}
            />
          </div>
          <Card>
            <CardHeader title="Tren harian" description="Kunjungan selesai vs terkirim" />
            {data.per_hari.length ? (
              <TrendChart
                data={data.per_hari}
                x="tanggal"
                xFormat={(v) => tanggalSingkat(v).slice(0, 6)}
                series={[
                  { key: "selesai", label: "Selesai" },
                  { key: "terkirim", label: "Terkirim" },
                ]}
              />
            ) : (
              <p className="py-8 text-center text-sm text-muted">Belum ada kunjungan selesai pada periode ini.</p>
            )}
          </Card>
          <Card>
            <CardHeader title="Per unit layanan" />
            <div className="space-y-4">
              {data.per_unit.map((u) => (
                <Meter key={u.unit} value={u.terkirim} max={u.selesai} label={`${u.unit} — ${angka(u.terkirim)}/${angka(u.selesai)}`} tone={(u.persen ?? 0) < 80 ? "warning" : "primary"} />
              ))}
              {!data.per_unit.length && <p className="text-sm text-muted">Tidak ada data.</p>}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

function AntrianTab() {
  const { can } = useAuth();
  // Bawaan "GAGAL"; "Semua status" memakai nilai SEMUA (string kosong akan kembali ke bawaan useUrlState).
  const [s, set] = useUrlState({ status: "GAGAL", fase: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useAntrian({ status: s.status && s.status !== "SEMUA" ? s.status : undefined, resource: s.fase || undefined, q: s.q || undefined, page: Number(s.page) });
  const ulang = useSsMutation((id: number) => api.post<{ status: string | null }>(`/satusehat/antrian/${id}/ulang`));

  const columns: Column<AntrianRow>[] = [
    {
      key: "pasien",
      header: "Kunjungan",
      cell: (r) => (
        <Link href={`/satusehat/kunjungan/${r.kunjungan_id}`} className="block hover:underline">
          <p className="font-semibold">{r.pasien_nama}</p>
          <p className="text-xs text-muted">
            {r.no_registrasi} · RM {r.no_rm} · {r.unit_nama}
          </p>
        </Link>
      ),
    },
    { key: "fase", header: "Data", cell: (r) => <span className="text-sm">{FASE_LABEL[r.resource]}</span>, hideOnMobile: true },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_ANTRIAN[r.status].tone} dot>{STATUS_ANTRIAN[r.status].label}</Badge> },
    {
      key: "keterangan",
      header: "Keterangan",
      cell: (r) => (
        <div className="max-w-md space-y-1 text-xs">
          {r.prasyarat?.map((m) => (
            <p key={m} className="flex gap-1.5 text-danger">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              {m}
            </p>
          ))}
          {!r.prasyarat?.length && r.last_error && <p className="line-clamp-2 text-danger">{r.last_error}</p>}
          {r.catatan?.map((m) => (
            <p key={m} className="text-warning">
              {m}
            </p>
          ))}
          {r.status === "TERKIRIM" && r.terkirim_at && <p className="text-muted">Terkirim {tanggalJam(r.terkirim_at)}</p>}
          {r.status === "PENDING" && <p className="text-muted">Percobaan berikutnya {tanggalJam(r.next_attempt_at)} · {r.attempts}×</p>}
        </div>
      ),
    },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) =>
        can("satusehat.kirim") && ["GAGAL", "PENDING", "DILEWATI"].includes(r.status) ? (
          <Button
            size="xs"
            variant="outline"
            icon={<RefreshCw />}
            loading={ulang.isPending && ulang.variables === r.id}
            disabled={ulang.isPending}
            onClick={async () => {
              try {
                const res = await ulang.mutateAsync(r.id);
                if (res.status === "TERKIRIM") toast.success("Berhasil terkirim");
                // null = baris sedang diklaim worker lain (status PROSES).
                else if (!res.status) toast.info("Sedang diproses worker — muat ulang sebentar lagi");
                else toast.warning(`Status: ${STATUS_ANTRIAN[res.status as StatusAntrian]?.label ?? res.status}`);
              } catch (e) {
                toastGagal(e);
              }
            }}
          >
            Kirim ulang
          </Button>
        ) : null,
    },
  ];

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="No. registrasi / RM / nama" />
        <Select value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} className="w-44">
          <option value="SEMUA">Semua status</option>
          {Object.entries(STATUS_ANTRIAN).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </Select>
        <Select value={s.fase} onChange={(e) => set({ fase: e.target.value, page: "1" })} className="w-52">
          <option value="">Semua data</option>
          {(Object.keys(FASE_LABEL) as Fase[]).map((k) => (
            <option key={k} value={k}>
              {FASE_LABEL[k]}
            </option>
          ))}
        </Select>
      </div>
      <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} />
      <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
    </Card>
  );
}

const PRASYARAT_HINT: Record<string, string> = {
  unit: "Tab Mapping → Lokasi",
  kamar: "Tab Mapping → Lokasi",
  dokter: "Tab Sinkron IHS (NIK dokter wajib diisi di Master Nakes)",
  pasien: "Tab Sinkron IHS (atau otomatis saat pendaftaran bila NIK valid)",
  kfa: "Tab Mapping → Obat (KFA)",
  loinc_param: "Tab Mapping → Parameter Lab",
  loinc_layanan: "Tab Mapping → Layanan Lab/Radiologi",
};

function PrasyaratTab() {
  const { data, isLoading, error, refetch } = usePrasyarat();
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  return (
    <Card>
      <CardHeader title="Kesiapan data" description="Data minimum agar pengiriman ke SATUSEHAT tidak ditolak." />
      <ul className="space-y-5">
        <li className="flex items-center justify-between gap-3 text-sm">
          <span className="font-semibold">Kredensial & Organization ID</span>
          {data.integrasi.kredensial_lengkap && data.integrasi.organization_id ? <Badge tone="success">Lengkap</Badge> : <Badge tone="danger">Belum lengkap</Badge>}
        </li>
        {data.items.map((i) => (
          <li key={i.kode}>
            <Meter value={i.ok} max={i.total} label={`${i.label} (${angka(i.ok)}/${angka(i.total)})`} tone={(i.persen ?? 0) >= 90 ? "primary" : i.wajib ? "danger" : "warning"}>
              <p className="mt-1 text-xs text-subtle">
                {i.wajib ? "Wajib" : "Dibutuhkan untuk data penunjang/obat"} · {PRASYARAT_HINT[i.kode]}
                {i.tanpa_nik ? ` · ${i.tanpa_nik} dokter belum memiliki NIK` : ""}
              </p>
            </Meter>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function SinkronTab() {
  const sinkron = useSsMutation((jenis: "pasien" | "nakes") => api.post<{ diproses: number; berhasil: number; tidak_ditemukan: number; gagal: number; galat: string[] }>("/satusehat/sinkron-massal", { jenis }));
  const lokasi = useSsMutation(() => api.post<{ diproses: number; berhasil: number; gagal: number; galat: string[] }>("/satusehat/location/sinkron-massal"));
  const [hasil, setHasil] = useState<Record<string, string>>({});
  const run = async (jenis: "pasien" | "nakes") => {
    try {
      const r = await sinkron.mutateAsync(jenis);
      setHasil((h) => ({ ...h, [jenis]: `Diproses ${r.diproses} · berhasil ${r.berhasil} · tidak ditemukan ${r.tidak_ditemukan} · gagal ${r.gagal}${r.galat.length ? ` — ${r.galat[0]}` : ""}` }));
      toast.success("Sinkron selesai");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {(
        [
          ["pasien", "IHS Number pasien", "Pasien berkunjung 90 hari terakhir yang punya NIK tetapi belum punya IHS Number. Maks 50 per proses."],
          ["nakes", "IHS Practitioner tenaga kesehatan", "Nakes aktif yang punya NIK tetapi belum punya IHS. Maks 50 per proses."],
        ] as const
      ).map(([jenis, judul, desc]) => (
        <Card key={jenis}>
          <CardHeader title={judul} description={desc} />
          <Button icon={<Play />} loading={sinkron.isPending && sinkron.variables === jenis} disabled={sinkron.isPending} onClick={() => run(jenis)}>
            Sinkronkan dari NIK
          </Button>
          {hasil[jenis] && <p className="mt-3 text-sm text-muted">{hasil[jenis]}</p>}
        </Card>
      ))}
      <Card>
        <CardHeader
          title="Location & Organization unit/kamar"
          description="Buat Organization sub-unit + Location untuk semua unit layanan & kamar yang belum terpetakan (kamar berinduk Location unit, beserta kelas layanan). Maks 30 per proses; butuh koordinat RS."
        />
        <Button
          icon={<Play />}
          loading={lokasi.isPending}
          onClick={async () => {
            try {
              const r = await lokasi.mutateAsync(undefined);
              setHasil((h) => ({ ...h, lokasi: `Diproses ${r.diproses} · berhasil ${r.berhasil} · gagal ${r.gagal}${r.galat.length ? ` — ${r.galat[0]}` : ""}` }));
              toast.success("Pembuatan Location selesai");
            } catch (e) {
              toastGagal(e);
            }
          }}
        >
          Buat Location yang belum ada
        </Button>
        {hasil.lokasi && <p className="mt-3 text-sm text-muted">{hasil.lokasi}</p>}
      </Card>
    </div>
  );
}

export function SatusehatPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tab: "ringkasan" });
  const worker = useSsMutation(() => api.post<{ diproses: number }>("/satusehat/worker"));
  return (
    <>
      <PageHeader
        title="SATUSEHAT"
        description="Pengiriman rekam medis elektronik ke platform SATUSEHAT Kemenkes (FHIR R4)."
        actions={
          <>
            {can("sistem.integrasi") && (
              <Link href="/sistem?tab=integrasi">
                <Button variant="outline" icon={<Settings2 />}>
                  Kredensial
                </Button>
              </Link>
            )}
            {can("satusehat.kirim") && (
              <Button
                icon={<CloudUpload />}
                loading={worker.isPending}
                onClick={async () => {
                  try {
                    const r = await worker.mutateAsync(undefined);
                    // Worker mengembalikan 0 juga saat integrasi belum aktif / worker lain sedang berjalan.
                    if (r.diproses) toast.success(`${r.diproses} antrean diproses`);
                    else toast.info("Tidak ada antrean yang jatuh tempo (atau integrasi belum aktif / worker sedang berjalan)");
                  } catch (e) {
                    toastGagal(e);
                  }
                }}
              >
                Proses antrean sekarang
              </Button>
            )}
          </>
        }
      />
      <div className="mb-5">
        <StatusIntegrasi />
      </div>
      <Tabs
        value={s.tab}
        onValueChange={(tab) => set({ tab })}
        items={[
          { value: "ringkasan", label: "Ringkasan" },
          { value: "antrian", label: "Antrean Kirim" },
          { value: "prasyarat", label: "Prasyarat" },
          { value: "mapping", label: "Mapping", hidden: !can("satusehat.mapping") },
          { value: "sinkron", label: "Sinkron IHS", hidden: !can("satusehat.mapping") },
          { value: "terminologi", label: "Terminologi", hidden: !can("satusehat.mapping", "master.kelola") },
        ]}
      >
        <TabPanel value="ringkasan">
          <RingkasanTab />
        </TabPanel>
        <TabPanel value="antrian">
          <AntrianTab />
        </TabPanel>
        <TabPanel value="prasyarat">
          <PrasyaratTab />
        </TabPanel>
        <TabPanel value="mapping">
          <MappingPanel />
        </TabPanel>
        <TabPanel value="terminologi">
          <TerminologiPanel />
        </TabPanel>
        <TabPanel value="sinkron">
          <SinkronTab />
        </TabPanel>
      </Tabs>
    </>
  );
}
