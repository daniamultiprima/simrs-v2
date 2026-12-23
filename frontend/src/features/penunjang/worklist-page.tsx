"use client";

/**
 * WORKLIST UNIT PENUNJANG — dipakai halaman /laboratorium, /radiologi,
 * /patologi-anatomi, /mikrobiologi, dan /endoskopi (konfigurasi di ./jenis.ts).
 * Order baru muncul otomatis (realtime) disertai bunyi notifikasi singkat;
 * order CITO selalu di urutan teratas & disorot merah.
 */
import { lazy, Suspense, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Siren } from "lucide-react";
import type { ReactNode } from "react";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { jam, tanggalSingkat, toInputDate } from "@/lib/format";
import type { Option } from "@/lib/types";
import { useUrlState } from "@/hooks/use-url-state";
import { ExportMenu } from "@/components/shared/export-menu";
import { useSocketEvent } from "@/hooks/use-socket";
import { PageHeader, Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { penunjangKeys, STATUS_ORDER, useOrderList, type JenisOrder, type OrderPenunjang } from "./api";
import { usePernah } from "@/hooks/use-pernah";

// PERFORMA: drawer hasil pemeriksaan (galeri lampiran, input hasil lanjut) dimuat lazy —
// diunduh saat kursor masuk ke baris / saat dibuka.
const muatOrderDrawer = () => import("./order-drawer");
const OrderDrawer = lazy(() => muatOrderDrawer().then((m) => ({ default: m.OrderDrawer })));
import { JENIS_PENUNJANG } from "./jenis";

const TABS = [
  { value: "baru", label: "Diminta", status: "DIMINTA" },
  { value: "proses", label: "Dikerjakan", status: "DITERIMA,SAMPEL_DIAMBIL,DIPROSES" },
  { value: "selesai", label: "Selesai", status: "SELESAI" },
  { value: "batal", label: "Batal", status: "BATAL" },
];

/** Bunyi "ding" singkat tanpa file audio (Web Audio API). */
function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {
    /* browser memblokir audio sebelum ada interaksi — abaikan */
  }
}

export function PenunjangWorklistPage({ jenis, extraActions }: { jenis: JenisOrder; extraActions?: ReactNode }) {
  const qc = useQueryClient();
  const cfg = JENIS_PENUNJANG[jenis];
  const Icon = cfg.icon;
  const storageKey = `simrs-unit-${jenis}`;
  const [state, setState] = useUrlState({ tab: "baru", q: "", page: "1", tanggal: toInputDate() });
  const [unitPilih, setUnitId] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const drawerTerpasang = usePernah(openId != null);

  const units = useQuery({ queryKey: ["unit-options", jenis], queryFn: () => api.get<Option<number>[]>("/master/unit/options", { jenis }), staleTime: 10 * 60_000 });

  // Ingat unit pilihan petugas di perangkat ini (dibaca sekali saat mount).
  const [unitTersimpan] = useState<number | null>(() => {
    try {
      return Number(localStorage.getItem(storageKey)) || null;
    } catch {
      return null;
    }
  });
  const unitId: number | null = units.data?.length
    ? (units.data.find((u) => u.value === (unitPilih ?? unitTersimpan))?.value ?? units.data[0].value)
    : null;

  const tab = TABS.find((t) => t.value === state.tab) ?? TABS[0];
  // Tab aktif (Diminta/Dikerjakan) tidak dibatasi tanggal agar order lama tidak terlewat.
  const pakaiTanggal = tab.value === "selesai" || tab.value === "batal";
  const { data, isLoading, error, refetch } = useOrderList({
    jenis,
    unit_id: unitId ?? undefined,
    status: tab.status,
    tanggal: pakaiTanggal ? state.tanggal : undefined,
    q: state.q,
    page: Number(state.page),
  });

  useSocketEvent<{ no_order: string; prioritas: string }>(unitId ? `${cfg.room}:${unitId}` : null, "order:baru", (p) => {
    beep();
    (p.prioritas === "CITO" ? toast.error : toast.info)(`Order baru ${p.no_order}${p.prioritas === "CITO" ? " — CITO" : ""}`);
    qc.invalidateQueries({ queryKey: penunjangKeys.all });
  });
  useSocketEvent(unitId ? `${cfg.room}:${unitId}` : null, "order:update", () => qc.invalidateQueries({ queryKey: penunjangKeys.all }));

  const columns: Column<OrderPenunjang>[] = [
    {
      key: "waktu",
      header: "Waktu",
      className: "whitespace-nowrap",
      cell: (o) => (
        <div>
          <p className="tabular font-semibold">{jam(o.waktu_order)}</p>
          <p className="text-xs text-muted">{tanggalSingkat(o.waktu_order)}</p>
        </div>
      ),
    },
    {
      key: "order",
      header: "No. Order",
      cell: (o) => (
        <div className="flex items-center gap-2">
          {o.prioritas === "CITO" && <Siren className="size-4 text-danger" />}
          <span className="font-bold">{o.no_order}</span>
        </div>
      ),
    },
    {
      key: "pasien",
      header: "Pasien",
      cell: (o) => (
        <div>
          <p className="font-semibold">{o.pasien_nama}</p>
          <p className="text-xs text-muted">RM {o.no_rm} · {o.kunjungan_jenis}</p>
        </div>
      ),
    },
    { key: "item", header: "Pemeriksaan", cell: (o) => <span className="line-clamp-2 max-w-72 text-muted">{o.ringkasan_item}</span> },
    { key: "asal", header: "Asal / Dokter", hideOnMobile: true, cell: (o) => (<div><p>{o.unit_asal_nama}</p><p className="text-xs text-muted">{o.dokter_pengirim_nama ?? "-"}</p></div>) },
    { key: "status", header: "Status", cell: (o) => (<div className="flex flex-col items-start gap-1"><StatusBadge status={o.status} map={STATUS_ORDER} />{o.prioritas === "CITO" && <Badge tone="danger">CITO</Badge>}</div>) },
  ];

  return (
    <>
      <PageHeader
        title={cfg.judul}
        description={cfg.deskripsi}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {extraActions}
            {(jenis === "LAB" || jenis === "RADIOLOGI") && <ExportMenu dataset="order-penunjang" params={{ jenis, q: state.q, status: tab.status, ...(pakaiTanggal ? { dari: state.tanggal, sampai: state.tanggal } : {}) }} />}
            <Icon className="size-5 text-primary-600" />
            <Select
              className="w-60"
              value={unitId ?? ""}
              onChange={(e) => {
                const v = Number(e.target.value);
                setUnitId(v);
                try {
                  localStorage.setItem(storageKey, String(v));
                } catch {
                  /* abaikan */
                }
              }}
              options={units.data ?? []}
            />
          </div>
        }
      />

      <Card padded={false}>
        <div className="space-y-3 border-b border-border p-4">
          <Tabs variant="pill" value={tab.value} onValueChange={(v) => setState({ tab: v, page: "1" })} items={TABS.map((t) => ({ value: t.value, label: t.label }))} />
          <div className="flex flex-wrap items-center gap-3">
            <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="Nama, No. RM, No. order" />
            {pakaiTanggal && <Input type="date" className="w-44" value={state.tanggal} onChange={(e) => setState({ tanggal: e.target.value, page: "1" })} />}
          </div>
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(o) => o.id}
          // Tunggu daftar unit; bila unit jenis ini belum ada / gagal dimuat jangan berputar selamanya.
          loading={isLoading || (!unitId && units.isLoading)}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          onRowClick={(o) => setOpenId(o.id)}
          onRowIntent={() => void muatOrderDrawer()}
          rowClassName={(o) => cn(o.prioritas === "CITO" && !["SELESAI", "BATAL"].includes(o.status) && "bg-danger-soft/60")}
          empty={<EmptyState title="Tidak ada order" description={tab.value === "baru" ? "Order baru akan muncul otomatis di sini." : undefined} />}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>

      {drawerTerpasang && (
        <Suspense fallback={null}>
          <OrderDrawer orderId={openId} onOpenChange={(o) => !o && setOpenId(null)} />
        </Suspense>
      )}
    </>
  );
}
