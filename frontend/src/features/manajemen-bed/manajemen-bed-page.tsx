"use client";

/**
 * MANAJEMEN BED — alur pasien rawat inap (backlog P2-03). Tab:
 *   Okupansi       : papan agregat per ruang (BOR, siap/kotor/dipesan, estimasi pulang, antrean) — realtime
 *   Daftar Tunggu  : permintaan bed dari IGD/RJ/OK/elektif → alokasi (pesan) bed → admisi
 *   Kebersihan     : tugas housekeeping bed kotor → sedang dibersihkan → siap
 *   Rencana Pulang : estimasi tanggal pulang, order pulang DPJP, waktu keluar ruangan
 *   Metrik         : turnaround kebersihan, waktu tunggu bed, discharge before noon
 * Status bed (KOSONG/TERISI/...) tetap diubah di Bed Board rawat inap.
 */
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { BarChart3, BedDouble, ClipboardList, DoorOpen, LayoutGrid, RefreshCw, Sparkles, Timer, UserRoundPlus, Users } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { angka } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { bedKeys, durasiMenit, useOkupansi, type UnitOkupansi } from "./api";
import { PermintaanTab } from "./permintaan-tab";
import { KebersihanTab } from "./kebersihan-tab";
import { RencanaPulangTab } from "./rencana-pulang-tab";
import { MetrikTab } from "./metrik-tab";
import { PanggilanAktifPanel } from "@/features/perangkat/panggilan-aktif";

/** Segmen bar status bed — warna sama dengan Bed Board rawat inap. */
const SEGMEN: { key: keyof Pick<UnitOkupansi, "terisi" | "siap" | "kotor" | "dibersihkan" | "dipesan" | "rusak">; label: string; cls: string }[] = [
  { key: "terisi", label: "Terisi", cls: "bg-primary-600" },
  { key: "siap", label: "Siap", cls: "bg-success" },
  { key: "kotor", label: "Kotor", cls: "bg-warning" },
  { key: "dibersihkan", label: "Dibersihkan", cls: "bg-info" },
  { key: "dipesan", label: "Dipesan", cls: "bg-violet-500" },
  { key: "rusak", label: "Rusak", cls: "bg-slate-400" },
];

function borTone(bor: number) {
  return bor >= 90 ? "text-danger" : bor >= 80 ? "text-warning" : "text-success";
}

function OkupansiTab({ onBuka }: { onBuka: (tab: string, unit: number) => void }) {
  const { data, isLoading, error, refetch, isFetching } = useOkupansi();
  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />;
  if (isLoading || !data) return <Skeleton className="h-80 w-full rounded-2xl" />;
  const r = data.ringkasan;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 2xl:grid-cols-6">
        <StatCard label="BOR saat ini" value={`${angka(r.bor, 1)}%`} hint={`${angka(r.terisi)} terisi dari ${angka(r.total)} TT`} icon={<BedDouble />} tone={r.bor >= 90 ? "danger" : r.bor >= 80 ? "warning" : "primary"} />
        <StatCard label="Bed siap pakai" value={r.siap} tone="success" icon={<Sparkles />} hint={r.dipesan ? `${angka(r.dipesan)} dipesan` : "Tidak ada yang dipesan"} />
        <StatCard label="Kotor / dibersihkan" value={`${angka(r.kotor)} / ${angka(r.dibersihkan)}`} tone="warning" icon={<Timer />} hint={r.rusak ? `${angka(r.rusak)} bed rusak` : undefined} />
        <StatCard label="Daftar tunggu" value={r.antrean} tone={r.antrean ? "danger" : "info"} icon={<Users />} hint={r.antrean_terlama_menit != null ? `Terlama ${durasiMenit(r.antrean_terlama_menit)}` : "Tidak ada antrean"} />
        <StatCard label="Estimasi pulang hari ini" value={r.estimasi_pulang_hari_ini} tone="accent" icon={<DoorOpen />} />
        <StatCard label="Order pulang" value={r.order_pulang} tone="info" icon={<ClipboardList />} hint="Menunggu keluar ruangan" />
      </div>

      {r.antrean_tanpa_ruang > 0 && (
        <p className="text-sm text-muted">
          <b className="text-fg">{angka(r.antrean_tanpa_ruang)}</b> permintaan bed belum menentukan ruang tujuan (tidak terhitung di kartu ruang).
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {SEGMEN.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span className={cn("size-2.5 rounded-full", s.cls)} /> {s.label}
            </span>
          ))}
        </div>
        <Button variant="ghost" size="sm" icon={<RefreshCw className={cn(isFetching && "animate-spin")} />} onClick={() => refetch()}>
          Muat ulang
        </Button>
      </div>

      {!data.units.length ? (
        <EmptyState icon={<BedDouble />} title="Belum ada ruang rawat" description="Tambahkan unit rawat, kamar, dan tempat tidur di Master Data." />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {data.units.map((u) => (
            <Card key={u.unit_id} className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate font-bold">{u.unit_nama}</h3>
                  <p className="text-xs text-muted">
                    {angka(u.total)} TT · terisi L {angka(u.terisi_l)} / P {angka(u.terisi_p)}
                  </p>
                </div>
                <div className="text-right">
                  <p className={cn("tabular text-2xl font-extrabold", borTone(u.bor))}>{angka(u.bor, 1)}%</p>
                  <p className="text-[11px] text-subtle">BOR</p>
                </div>
              </div>

              <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface-3" role="img" aria-label={SEGMEN.map((s) => `${s.label} ${u[s.key]}`).join(", ")}>
                {SEGMEN.map((s) => (u[s.key] > 0 ? <span key={s.key} className={s.cls} style={{ width: `${(u[s.key] / Math.max(1, u.total)) * 100}%` }} title={`${s.label}: ${u[s.key]}`} /> : null))}
              </div>

              <dl className="grid grid-cols-3 gap-2 text-center text-xs">
                {[
                  ["Siap", u.siap, u.siap_isolasi ? `${u.siap_isolasi} isolasi` : null],
                  ["Kotor", u.kotor + u.dibersihkan, u.kotor_terlama_menit != null ? `terlama ${durasiMenit(u.kotor_terlama_menit)}` : null],
                  ["Dipesan", u.dipesan, u.rusak ? `${u.rusak} rusak` : null],
                ].map(([k, v, h]) => (
                  <div key={k as string} className="rounded-lg bg-surface-2 px-2 py-2">
                    <dt className="text-muted">{k}</dt>
                    <dd className="tabular text-lg font-bold text-fg">{angka(v as number)}</dd>
                    {h && <dd className="truncate text-[11px] text-subtle">{h}</dd>}
                  </div>
                ))}
              </dl>

              <div className="flex flex-wrap gap-2 text-xs">
                <Badge tone={u.estimasi_pulang_hari_ini ? "accent" : "neutral"}>Pulang hari ini {u.estimasi_pulang_hari_ini}</Badge>
                <Badge tone="neutral">Besok {u.estimasi_pulang_besok}</Badge>
                {u.order_pulang > 0 && <Badge tone="info">Order pulang {u.order_pulang}</Badge>}
                {u.antrean > 0 && (
                  <Badge tone={u.antrean_cito ? "danger" : "warning"}>
                    Antrean {u.antrean}
                    {u.antrean_cito ? ` · ${u.antrean_cito} cito` : ""}
                  </Badge>
                )}
              </div>

              <div className="mt-auto flex flex-wrap gap-2 border-t border-border pt-3">
                <Button size="xs" variant="ghost" onClick={() => onBuka("permintaan", u.unit_id)}>
                  Daftar tunggu
                </Button>
                <Button size="xs" variant="ghost" onClick={() => onBuka("kebersihan", u.unit_id)}>
                  Kebersihan
                </Button>
                <Button size="xs" variant="ghost" onClick={() => onBuka("pulang", u.unit_id)}>
                  Rencana pulang
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function ManajemenBedPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [s, setS] = useUrlState({ tab: "okupansi", unit: "" });
  const okupansi = useOkupansi();

  // Perubahan bed di mana pun (admisi, pulang, pindah, kebersihan, alokasi) → muat ulang.
  useSocketEvent("bed:papan", "bed:update", () => {
    qc.invalidateQueries({ queryKey: bedKeys.all });
  });

  const units = okupansi.data?.units;
  const antrean = okupansi.data?.ringkasan.antrean ?? 0;
  const kotor = (okupansi.data?.ringkasan.kotor ?? 0) + (okupansi.data?.ringkasan.dibersihkan ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manajemen Bed"
        description="Okupansi ruang rawat, daftar tunggu bed, kebersihan bed, dan rencana pulang pasien."
        actions={
          can("rawat_inap.lihat") ? (
            <Link href="/rawat-inap" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] font-semibold hover:bg-surface-2 [&_svg]:size-4">
              <LayoutGrid /> Bed Board
            </Link>
          ) : null
        }
      />
      <PanggilanAktifPanel room="bed:papan" />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "okupansi", label: "Okupansi", icon: <BedDouble /> },
          { value: "permintaan", label: "Daftar Tunggu", icon: <UserRoundPlus />, badge: antrean ? <Badge tone="warning">{antrean}</Badge> : null },
          { value: "kebersihan", label: "Kebersihan", icon: <Sparkles />, badge: kotor ? <Badge tone="warning">{kotor}</Badge> : null },
          { value: "pulang", label: "Rencana Pulang", icon: <DoorOpen /> },
          { value: "metrik", label: "Metrik", icon: <BarChart3 /> },
        ]}
      >
        <TabPanel value="okupansi">
          <OkupansiTab onBuka={(tab, unit) => setS({ tab, unit: String(unit) })} />
        </TabPanel>
        <TabPanel value="permintaan">
          <PermintaanTab units={units} unit={s.unit} onUnit={(unit) => setS({ unit })} />
        </TabPanel>
        <TabPanel value="kebersihan">
          <KebersihanTab units={units} unit={s.unit} onUnit={(unit) => setS({ unit })} />
        </TabPanel>
        <TabPanel value="pulang">
          <RencanaPulangTab units={units} unit={s.unit} onUnit={(unit) => setS({ unit })} />
        </TabPanel>
        <TabPanel value="metrik">
          <MetrikTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}
