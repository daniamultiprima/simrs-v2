"use client";

/**
 * MANAJER PELAYANAN PASIEN (MPP) — worklist pasien rawat inap aktif: status kasus MPP,
 * lama rawat vs estimasi, readmisi ≤ 30 hari, dan saran skrining dari data sistem.
 * Klik baris → Formulir A/B kasus (/mpp/[kunjunganId]).
 */
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, ClipboardList, RefreshCw, RotateCcw, ShieldAlert, Sparkles, UserRoundCheck } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { relatif, tanggal, umur } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Select, Switch } from "@/components/ui/input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { EmptyState } from "@/components/ui/feedback";
import { STATUS_MPP, useKonstantaMpp, useUnitRawatMpp, useWorklistMpp, type StatusMpp, type WorklistMpp } from "./api";

const URUT: (StatusMpp | "BELUM")[] = ["BELUM", "SKRINING", "ASESMEN", "PERENCANAAN", "MONITORING", "TIDAK_PERLU", "TERMINASI"];
const statusOf = (r: WorklistMpp): StatusMpp | "BELUM" => r.mpp_status ?? "BELUM";

export function MppPage() {
  const router = useRouter();
  const { user } = useAuth();
  const [s, setS] = useUrlState({ status: "", unit: "", q: "", saya: "" });
  const units = useUnitRawatMpp();
  const konstanta = useKonstantaMpp();
  const { data, isLoading, error, refetch, isFetching } = useWorklistMpp({ unit_id: s.unit, q: s.q, saya: s.saya === "1" });
  const labelSkrining = useMemo(() => new Map((konstanta.data?.skrining ?? []).map((b) => [b.kode, b.label])), [konstanta.data]);

  const jumlah = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of data ?? []) m[statusOf(r)] = (m[statusOf(r)] ?? 0) + 1;
    return m;
  }, [data]);
  const rows = useMemo(() => (s.status ? (data ?? []).filter((r) => statusOf(r) === s.status) : data), [data, s.status]);

  const kolom: Column<WorklistMpp>[] = [
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 truncate font-bold">
            {r.rahasia && <ShieldAlert className="size-3.5 shrink-0 text-warning" aria-label="Pasien rahasia" />}
            {r.pasien_nama}
          </p>
          <p className="truncate text-xs text-muted">{[r.no_rm ? `RM ${r.no_rm}` : null, r.jenis_kelamin, r.tanggal_lahir ? umur(r.tanggal_lahir) : `${r.umur_tahun} th`].filter(Boolean).join(" · ")}</p>
          {r.readmisi_30 && (
            <Badge tone="danger" className="mt-1">
              <RotateCcw className="size-3" /> Readmisi ≤ 30 hari
            </Badge>
          )}
        </div>
      ),
    },
    { key: "ruang", header: "Ruang / DPJP", cell: (r) => <div className="min-w-0"><p className="truncate font-semibold">{r.bed_nama ?? r.unit_nama}</p><p className="truncate text-xs text-muted">{r.dokter_nama || "-"} · {r.penjamin_nama}</p></div> },
    {
      key: "los",
      header: "Lama rawat",
      align: "right",
      cell: (r) => (
        <div className="tabular text-right">
          <p className={cn("font-semibold", r.lewat_estimasi && "text-danger")}>{r.los_hari} hari</p>
          {r.estimasi_los_hari != null && <p className="text-xs text-muted">estimasi {r.estimasi_los_hari} hari</p>}
        </div>
      ),
    },
    {
      key: "pulang",
      header: "Estimasi pulang",
      hideOnMobile: true,
      cell: (r) =>
        r.estimasi_pulang ? (
          <div>
            <p className={cn("font-semibold", r.lewat_estimasi && "text-danger")}>{tanggal(r.estimasi_pulang)}</p>
            {r.order_pulang_at && <p className="text-xs text-info">Sudah order pulang</p>}
          </div>
        ) : (
          <span className="text-subtle">—</span>
        ),
    },
    {
      key: "status",
      header: "Status MPP",
      cell: (r) => (
        <div>
          <StatusBadge status={statusOf(r)} map={STATUS_MPP} />
          {r.mpp_nama && <p className="mt-1 truncate text-xs text-muted">MPP: {r.mpp_pengguna_id === user?.id ? "saya" : r.mpp_nama}</p>}
          {r.kunjungan_status === "SELESAI" && <p className="text-xs text-warning">Pasien sudah pulang</p>}
        </div>
      ),
    },
    {
      key: "info",
      header: "Saran / catatan",
      hideOnMobile: true,
      cell: (r) =>
        r.saran_skrining.length ? (
          <div className="flex max-w-56 flex-wrap gap-1">
            {r.saran_skrining.map((k) => (
              <Badge key={k} tone="accent" className="whitespace-normal">
                <Sparkles className="size-3 shrink-0" /> {(labelSkrining.get(k) ?? k).split(" (")[0]}
              </Badge>
            ))}
          </div>
        ) : r.catatan_terakhir ? (
          <span className="text-xs text-muted">Catatan {relatif(r.catatan_terakhir)}</span>
        ) : (
          <span className="text-subtle">—</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manajer Pelayanan Pasien"
        description="Skrining, asesmen, perencanaan & monitoring pasien rawat inap (Formulir A/B MPP) serta perencanaan pulang."
        actions={
          <Button variant="outline" size="sm" icon={<RefreshCw className={cn(isFetching && "animate-spin")} />} onClick={() => refetch()}>
            Muat ulang
          </Button>
        }
      />
      <Card padded={false}>
        <div className="space-y-3 border-b border-border p-4">
          <Tabs
            variant="pill"
            value={s.status || "SEMUA"}
            onValueChange={(v) => setS({ status: v === "SEMUA" ? "" : v })}
            items={[
              { value: "SEMUA", label: "Semua", badge: data ? <Badge>{data.length}</Badge> : null },
              ...URUT.map((st) => ({ value: st, label: STATUS_MPP[st].label, badge: jumlah[st] ? <Badge tone={st === "BELUM" ? "warning" : "neutral"}>{jumlah[st]}</Badge> : null })),
            ]}
          />
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <Select aria-label="Ruang" className="sm:w-60" value={s.unit} onChange={(e) => setS({ unit: e.target.value })} placeholder="Semua ruang" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} />
            <SearchInput value={s.q} onChange={(q) => setS({ q })} placeholder="Nama / No. RM / No. registrasi" className="sm:w-72" />
            <Switch checked={s.saya === "1"} onChange={(v) => setS({ saya: v ? "1" : "" })} label="Kasus saya" />
          </div>
        </div>
        <DataTable
          columns={kolom}
          rows={rows}
          rowKey={(r) => r.kunjungan_id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          onRowClick={(r) => router.push(`/mpp/${r.kunjungan_id}`)}
          onRowIntent={(r) => router.prefetch(`/mpp/${r.kunjungan_id}`)}
          rowClassName={(r) => (r.lewat_estimasi ? "bg-danger-soft/30" : undefined)}
          empty={
            <EmptyState
              icon={s.status === "BELUM" ? <ClipboardList /> : s.saya ? <UserRoundCheck /> : <CalendarClock />}
              title={s.saya === "1" ? "Belum ada kasus yang Anda pegang" : s.status ? "Tidak ada pasien pada status ini" : "Tidak ada pasien rawat inap aktif"}
            />
          }
        />
      </Card>
    </div>
  );
}
