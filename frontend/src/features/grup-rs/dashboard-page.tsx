"use client";

/**
 * DASHBOARD GRUP RS (hub) — konsolidasi KPI AGREGAT antar-RS (bukan data pasien): kunjungan,
 * BOR/ALOS/TOI/BTO, pendapatan/penerimaan (bila diizinkan anggota & pembaca berizin laporan.keuangan),
 * klaim JKN & pending, INM, kepatuhan SATUSEHAT; status sinkron & umur data; drill-down per RS;
 * tombol SSO "Buka RS" (grup_rs.sso). Di instalasi ANGGOTA halaman ini menampilkan status keanggotaan.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Activity, BedDouble, Building2, ExternalLink, FileWarning, HeartPulse, RefreshCw, ShieldCheck, Users, Wallet } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, relatif, rupiah, tanggalJam } from "@/lib/format";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Drawer } from "@/components/ui/modal";
import { periodeIni, useDashboard, useDrilldown, useGrupMutation, useKonfigurasi, useTujuanSso, type DashboardRs, type Konfigurasi, type Kpi } from "./api";

const persen = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${angka(v, 1)}%`);
const nilai = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "—" : angka(v, d));

async function bukaSso(anggotaId: number) {
  try {
    const r = await api.post<{ url: string; berlaku_detik: number }>("/grup-rs/sso/buka", { anggota_id: anggotaId });
    // Token di fragmen URL (#) — tidak terkirim ke server/log; berumur pendek & sekali pakai.
    const w = window.open(r.url, "_blank", "noopener,noreferrer");
    if (!w) toast.info("Izinkan pop-up untuk membuka RS anggota, atau ulangi.");
  } catch (e) {
    toastGagal(e);
  }
}

function UmurBadge({ r }: { r: DashboardRs }) {
  if (!r.data) return <Badge tone="neutral">Belum ada data</Badge>;
  return (
    <Badge tone={r.basi ? "warning" : "success"} dot>
      {r.umur_menit !== null && r.umur_menit < 1 ? "baru saja" : `${angka(r.umur_menit ?? 0)} mnt`}
      {r.basi ? " · basi" : ""}
    </Badge>
  );
}

function DashboardHub({ konf }: { konf: Konfigurasi }) {
  const { can } = useAuth();
  const [periode, setPeriode] = useState(periodeIni());
  const [drill, setDrill] = useState<string | null>(null);
  const { data, isLoading, error, refetch, isFetching } = useDashboard(periode);
  const tarik = useGrupMutation((v: { periode: string }) => api.post<{ sukses: number; gagal: number }>("/grup-rs/kpi/tarik", v));
  const bolehSso = can("grup_rs.sso");
  const uang = Boolean(data?.total.keuangan) || Boolean(data?.rs.some((r) => r.data?.keuangan));

  const doTarik = async () => {
    try {
      const r = await tarik.mutateAsync({ periode });
      if (r.gagal) toast.warning(`KPI ditarik: ${r.sukses} berhasil, ${r.gagal} gagal — lihat status sinkron`);
      else toast.success(`KPI ditarik dari ${r.sukses} RS`);
    } catch (e) {
      toastGagal(e);
    }
  };

  const t = data?.total;
  const columns: Column<DashboardRs>[] = [
    {
      key: "rs",
      header: "RS",
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-semibold">{r.nama}</p>
          <p className="font-mono text-xs text-muted">
            {r.kode} {r.sumber === "HUB" && <Badge tone="primary">Hub</Badge>} {r.status !== "AKTIF" && <Badge tone="warning">{r.status}</Badge>}
          </p>
        </div>
      ),
    },
    { key: "umur", header: "Umur data", cell: (r) => <UmurBadge r={r} /> },
    { key: "kunjungan", header: "Kunjungan", align: "right", cell: (r) => (r.data ? <span title={`RJ ${r.data.kunjungan.rj} · IGD ${r.data.kunjungan.igd} · RI ${r.data.kunjungan.ri}`}>{angka(r.data.kunjungan.total)}</span> : "—") },
    { key: "bor", header: "BOR", align: "right", cell: (r) => persen(r.data?.rawat_inap.bor) },
    { key: "alos", header: "ALOS", align: "right", hideOnMobile: true, cell: (r) => nilai(r.data?.rawat_inap.alos) },
    { key: "toi", header: "TOI", align: "right", hideOnMobile: true, cell: (r) => nilai(r.data?.rawat_inap.toi) },
    { key: "bto", header: "BTO", align: "right", hideOnMobile: true, cell: (r) => nilai(r.data?.rawat_inap.bto) },
    ...(uang
      ? [{ key: "pendapatan", header: "Pendapatan", align: "right" as const, hideOnMobile: true, cell: (r: DashboardRs) => (r.data?.keuangan ? rupiah(r.data.keuangan.pendapatan) : <span className="text-xs text-subtle">tidak dibagikan</span>) }]
      : []),
    { key: "pending", header: "Klaim pending", align: "right", cell: (r) => (r.data ? `${angka(r.data.klaim.pending + r.data.klaim.dispute)} (${persen(r.data.klaim.persen_pending)})` : "—") },
    { key: "inm", header: "INM capai target", align: "right", hideOnMobile: true, cell: (r) => (r.data ? `${r.data.mutu.memenuhi_target}/${r.data.mutu.terisi}` : "—") },
    { key: "ss", header: "SATUSEHAT Encounter", align: "right", hideOnMobile: true, cell: (r) => persen(r.data?.satusehat?.modul.find((m) => m.modul === "ENCOUNTER")?.persen) },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) => (
        <div className="flex justify-end gap-1">
          <Button size="xs" variant="ghost" onClick={() => setDrill(r.kode)}>
            Rincian
          </Button>
          {bolehSso && r.sumber === "ANGGOTA" && r.status === "AKTIF" && r.ada_web && r.anggota_id && (
            <Button size="xs" variant="outline" icon={<ExternalLink />} onClick={() => bukaSso(r.anggota_id!)}>
              Buka
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Dashboard Grup RS"
        description={`Hub ${konf.nama_rs ?? ""} (${konf.kode_rs ?? "-"}) — angka AGREGAT per RS, ditarik otomatis tiap ${konf.kpi_interval_menit} menit.`}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Periode" className="w-40">
              <Input type="month" value={periode} max={periodeIni()} onChange={(e) => e.target.value && setPeriode(e.target.value)} />
            </Field>
            <Button icon={<RefreshCw />} loading={tarik.isPending} onClick={doTarik}>
              Tarik sekarang
            </Button>
          </div>
        }
      />
      {error ? (
        <ErrorState message={(error as Error).message} onRetry={() => void refetch()} error={error} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Kunjungan grup" value={t ? angka(t.kunjungan.total) : "…"} hint={t ? `RJ ${angka(t.kunjungan.rj)} · IGD ${angka(t.kunjungan.igd)} · RI ${angka(t.kunjungan.ri)} · ${t.jumlah_rs} RS` : undefined} icon={<Users />} />
            <StatCard label="BOR grup" value={t ? persen(t.rawat_inap.bor) : "…"} hint={t ? `ALOS ${nilai(t.rawat_inap.alos)} · TOI ${nilai(t.rawat_inap.toi)} · BTO ${nilai(t.rawat_inap.bto)}` : undefined} icon={<BedDouble />} tone="info" />
            <StatCard label="Klaim JKN pending/dispute" value={t ? angka(t.klaim.pending + t.klaim.dispute) : "…"} hint={t ? `${persen(t.klaim.persen_pending)} dari ${angka(t.klaim.diajukan)} diajukan` : undefined} icon={<FileWarning />} tone="warning" />
            {t?.keuangan ? (
              <StatCard label="Pendapatan grup" value={rupiah(t.keuangan.pendapatan)} hint={`Penerimaan ${rupiah(t.keuangan.penerimaan)} · ${t.keuangan.jumlah_rs} RS berbagi`} icon={<Wallet />} tone="success" />
            ) : (
              <StatCard label="INM mencapai target" value={t ? persen(t.mutu.persen_memenuhi) : "…"} hint={t ? `${t.mutu.memenuhi_target} dari ${t.mutu.terisi} capaian terisi` : undefined} icon={<HeartPulse />} tone="success" />
            )}
          </div>
          {t?.satusehat && (
            <Card>
              <CardHeader title="Kepatuhan 5 modul SATUSEHAT (grup)" icon={<ShieldCheck />} />
              <div className="mt-3 grid gap-2 sm:grid-cols-5">
                {t.satusehat.modul.map((m) => (
                  <div key={m.modul} className="rounded-lg border border-border p-3">
                    <p className="text-xs text-muted">{m.modul}</p>
                    <p className="tabular text-lg font-bold">{persen(m.persen)}</p>
                    <p className="text-xs text-subtle">
                      {angka(m.terpenuhi)}/{angka(m.wajib)}
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          )}
          <Card padded={false}>
            <div className="p-4 pb-0">
              <CardHeader title="Perbandingan antar-RS" description={`Periode ${periode}${isFetching ? " · memuat…" : ""}. Data dianggap basi bila lebih tua dari ${data?.batas_basi_menit ?? "-"} menit.`} icon={<Building2 />} />
            </div>
            <div className="p-4">
              <DataTable columns={columns} rows={data?.rs} rowKey={(r) => r.kode} loading={isLoading} empty="Belum ada RS anggota aktif" onRowClick={(r) => setDrill(r.kode)} />
            </div>
          </Card>
          {data?.rs.some((r) => r.sinkron?.galat) && (
            <Alert tone="warning" title="Ada RS yang gagal disinkronkan">
              {data.rs
                .filter((r) => r.sinkron?.galat)
                .map((r) => `${r.kode}: ${r.sinkron?.galat} (gagal beruntun ${r.sinkron?.gagal_beruntun}×)`)
                .join(" · ")}
            </Alert>
          )}
        </>
      )}
      <DrilldownDrawer kode={drill} onClose={() => setDrill(null)} />
    </div>
  );
}

function RincianKpi({ d }: { d: Kpi }) {
  return (
    <div className="space-y-4">
      <DescList
        cols={3}
        items={[
          { label: "Kunjungan RJ / IGD / RI", value: `${angka(d.kunjungan.rj)} / ${angka(d.kunjungan.igd)} / ${angka(d.kunjungan.ri)}` },
          { label: "Pasien baru", value: angka(d.kunjungan.pasien_baru) },
          { label: "BOR · ALOS · TOI · BTO", value: `${persen(d.rawat_inap.bor)} · ${nilai(d.rawat_inap.alos)} · ${nilai(d.rawat_inap.toi)} · ${nilai(d.rawat_inap.bto)}` },
          { label: "NDR · GDR (‰)", value: `${nilai(d.rawat_inap.ndr)} · ${nilai(d.rawat_inap.gdr)}` },
          { label: "Pasien keluar RI", value: angka(d.rawat_inap.pasien_keluar) },
          { label: "TT rerata", value: angka(d.rawat_inap.tt_rerata, 1) },
          ...(d.keuangan ? [{ label: "Pendapatan · penerimaan", value: `${rupiah(d.keuangan.pendapatan)} · ${rupiah(d.keuangan.penerimaan)}` }] : []),
          { label: "Klaim: belum diajukan · diajukan", value: `${angka(d.klaim.belum_diajukan)} · ${angka(d.klaim.diajukan)}` },
          { label: "Klaim: pending · dispute · tidak layak · dibayar", value: `${angka(d.klaim.pending)} · ${angka(d.klaim.dispute)} · ${angka(d.klaim.tidak_layak)} · ${angka(d.klaim.dibayar)}` },
          ...(d.klaim.nilai ? [{ label: "Nilai klaim pending/dispute", value: rupiah(d.klaim.nilai.pending ?? 0) }] : []),
          { label: "Data mart BI dihitung", value: d.data_mart_dihitung_at ? tanggalJam(d.data_mart_dihitung_at) : "—" },
        ]}
      />
      <div>
        <p className="mb-2 text-sm font-semibold">Indikator Mutu Nasional</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="py-1">Indikator</th>
                <th className="py-1 text-right">Target</th>
                <th className="py-1 text-right">Capaian</th>
                <th className="py-1 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {d.mutu.rincian.map((m) => (
                <tr key={m.kode} className="border-t border-border">
                  <td className="py-1.5">{m.nama}</td>
                  <td className="tabular py-1.5 text-right">
                    {m.arah === "TURUN" ? "≤" : "≥"} {angka(m.target, 2)}
                  </td>
                  <td className="tabular py-1.5 text-right">{nilai(m.nilai)}</td>
                  <td className="py-1.5 text-right">{m.memenuhi === null ? <Badge tone="neutral">Belum diisi</Badge> : m.memenuhi ? <Badge tone="success">Tercapai</Badge> : <Badge tone="danger">Belum</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {d.satusehat && (
        <div>
          <p className="mb-2 text-sm font-semibold">Kepatuhan SATUSEHAT ({angka(d.satusehat.total_kunjungan)} kunjungan selesai)</p>
          <div className="flex flex-wrap gap-2">
            {d.satusehat.modul.map((m) => (
              <Badge key={m.modul} tone={m.persen === null ? "neutral" : m.persen >= 90 ? "success" : m.persen >= 70 ? "warning" : "danger"}>
                {m.modul}: {persen(m.persen)}
              </Badge>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function DrilldownDrawer({ kode, onClose }: { kode: string | null; onClose: () => void }) {
  const { data, isLoading, error } = useDrilldown(kode);
  const [pilih, setPilih] = useState<string | null>(null);
  const terpilih = data?.riwayat.find((r) => r.periode === pilih) ?? data?.riwayat[0];
  return (
    <Drawer
      open={Boolean(kode)}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setPilih(null);
        }
      }}
      title={data ? `${data.rs.nama} (${data.rs.kode})` : "Rincian RS"}
      description="Riwayat KPI agregat per bulan (maks. 12 bulan tersimpan di hub)."
      width="max-w-3xl"
    >
      {isLoading ? (
        <Spinner label="Memuat…" />
      ) : error ? (
        <ErrorState message={(error as Error).message} />
      ) : data ? (
        <div className="space-y-5">
          {data.rs.sumber === "ANGGOTA" && (
            <DescList
              items={[
                { label: "Status", value: data.rs.status },
                { label: "Kontak terakhir", value: data.rs.terakhir_kontak_at ? relatif(data.rs.terakhir_kontak_at) : "—" },
                { label: "Versi aplikasi", value: data.rs.versi_aplikasi ?? "—" },
                { label: "Galat sinkron terakhir", value: data.rs.kpi_galat ?? "—" },
              ]}
            />
          )}
          {!data.riwayat.length ? (
            <EmptyState title="Belum ada KPI tersimpan" description="Tekan “Tarik sekarang” di dashboard." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead className="text-left text-xs text-muted">
                    <tr>
                      <th className="py-1">Periode</th>
                      <th className="py-1 text-right">Kunjungan</th>
                      <th className="py-1 text-right">BOR</th>
                      <th className="py-1 text-right">ALOS</th>
                      <th className="py-1 text-right">Klaim pending</th>
                      <th className="py-1 text-right">Ditarik</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.riwayat.map((r) => (
                      <tr key={r.periode} className={`cursor-pointer border-t border-border hover:bg-surface-2 ${terpilih?.periode === r.periode ? "bg-primary-soft" : ""}`} onClick={() => setPilih(r.periode)}>
                        <td className="py-1.5 font-medium">{r.periode}</td>
                        <td className="tabular py-1.5 text-right">{angka(r.data.kunjungan.total)}</td>
                        <td className="tabular py-1.5 text-right">{persen(r.data.rawat_inap.bor)}</td>
                        <td className="tabular py-1.5 text-right">{nilai(r.data.rawat_inap.alos)}</td>
                        <td className="tabular py-1.5 text-right">{angka(r.data.klaim.pending + r.data.klaim.dispute)}</td>
                        <td className="py-1.5 text-right text-xs text-muted">{relatif(r.ditarik_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {terpilih && (
                <Card>
                  <CardHeader title={`Rincian ${terpilih.periode}`} description={`${terpilih.data.dari} s.d. ${terpilih.data.sampai}`} icon={<Activity />} />
                  <div className="mt-3">
                    <RincianKpi d={terpilih.data} />
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      ) : null}
    </Drawer>
  );
}

function PanelSso() {
  const { data, isLoading } = useTujuanSso(true);
  return (
    <Card>
      <CardHeader title="Buka RS anggota (SSO grup)" description="Masuk ke RS anggota tanpa login ulang. Hak akses ditentukan RS anggota (pemetaan peran lokal); 2FA tetap berlaku." icon={<ExternalLink />} />
      <div className="mt-3 flex flex-wrap gap-2">
        {isLoading ? (
          <Spinner />
        ) : !data?.length ? (
          <p className="text-sm text-muted">Belum ada RS anggota aktif dengan URL web.</p>
        ) : (
          data.map((a) => (
            <Button key={a.id} variant="outline" icon={<ExternalLink />} onClick={() => bukaSso(a.id)}>
              {a.nama}
            </Button>
          ))
        )}
      </div>
    </Card>
  );
}

export function GrupRsDashboardPage() {
  const { can } = useAuth();
  const { data: konf, isLoading, error, refetch } = useKonfigurasi();
  if (isLoading) return <Spinner label="Memuat konfigurasi grup…" />;
  if (error || !konf) return <ErrorState message={(error as Error)?.message ?? "Gagal memuat"} onRetry={() => void refetch()} error={error} />;

  if (konf.peran === "HUB") {
    if (can("grup_rs.lihat", "grup_rs.kelola")) return <DashboardHub konf={konf} />;
    return (
      <div className="space-y-5">
        <PageHeader title="Grup RS" description={`Hub ${konf.nama_rs ?? ""}`} />
        <PanelSso />
      </div>
    );
  }
  if (konf.peran === "ANGGOTA") {
    return (
      <div className="space-y-5">
        <PageHeader title="Grup RS" description="Instalasi ini adalah ANGGOTA grup. Dashboard konsolidasi tersedia di hub." />
        <Card>
          <DescList
            items={[
              { label: "RS ini", value: `${konf.nama_rs ?? "-"} (${konf.kode_rs ?? "-"})` },
              { label: "Hub", value: konf.hub ? `${konf.hub.nama} (${konf.hub.kode})` : "-" },
              { label: "Status keanggotaan", value: <Badge tone={konf.status === "AKTIF" ? "success" : "warning"}>{konf.status}</Badge> },
              { label: "SSO grup", value: konf.sso_aktif ? "Aktif" : "Nonaktif" },
            ]}
          />
        </Card>
        <Alert tone="info" title="Yang dibagikan ke hub">
          Hanya angka agregat bulanan (kunjungan, indikator rawat inap, klaim, INM, kepatuhan SATUSEHAT; keuangan hanya bila diizinkan). Data pasien hanya keluar dalam rujukan grup yang Anda kirim.
        </Alert>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <PageHeader title="Grup RS" description="Federasi multi-RS: satu instalasi menjadi hub, instalasi lain menjadi anggota." />
      <EmptyState
        icon={<Building2 />}
        title="Instalasi ini belum tergabung dalam grup RS"
        description="Super Admin dapat menjadikan instalasi ini hub grup atau mengaktifkannya sebagai anggota dengan paket aktivasi dari hub."
        action={
          can("grup_rs.kelola") ? (
            <Link href="/grup-rs/pengaturan">
              <Button>Buka pengaturan grup</Button>
            </Link>
          ) : undefined
        }
      />
    </div>
  );
}
