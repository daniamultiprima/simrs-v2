"use client";

/**
 * WORKLIST DEPO FARMASI — resep masuk realtime, CITO di atas, antrean FIFO.
 * Depo pilihan petugas diingat di perangkat ini.
 */
import { lazy, Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Boxes, Gauge, PackageX, ShoppingBag, Siren } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { jam, relatif, tanggalSingkat, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { ExportMenu } from "@/components/shared/export-menu";
import { useSocketEvent } from "@/hooks/use-socket";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { PenjualanBebasModal } from "./penjualan-bebas";
import { farmasiKeys, JENIS_RESEP_LABEL, STATUS_RESEP, useDepoOptions, useResepList, useStokKritis, type Resep } from "./api";
import { usePernah } from "@/hooks/use-pernah";

// PERFORMA: drawer proses resep dimuat lazy (diunduh saat kursor masuk ke baris / saat dibuka).
const muatResepDrawer = () => import("./resep-drawer");
const ResepDrawer = lazy(() => muatResepDrawer().then((m) => ({ default: m.ResepDrawer })));

const TABS = [
  { value: "baru", label: "Resep Baru", status: "DIKIRIM" },
  { value: "telaah", label: "Disiapkan", status: "DITELAAH" },
  { value: "siap", label: "Siap Diserahkan", status: "DISIAPKAN" },
  { value: "selesai", label: "Diserahkan", status: "DISERAHKAN" },
  { value: "batal", label: "Batal", status: "BATAL" },
];

const DEPO_KEY = "simrs-depo-farmasi";

export function FarmasiWorklistPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const depos = useDepoOptions();
  const [depoId, setDepoId] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [bebasOpen, setBebasOpen] = useState(false);
  const drawerTerpasang = usePernah(openId != null);
  const [state, setState] = useUrlState({ tab: "baru", q: "", page: "1", tanggal: toInputDate(), jenis: "" });

  useEffect(() => {
    if (!depos.data?.length || depoId) return;
    let saved: number | null = null;
    try {
      saved = Number(localStorage.getItem(DEPO_KEY)) || null;
    } catch {
      /* abaikan */
    }
    setDepoId(depos.data.find((d) => d.value === saved)?.value ?? depos.data[0].value);
  }, [depos.data, depoId]);

  // [N2-26] Peringatan stok kritis obat FORNAS/formularium di depo terpilih.
  const kritis = useStokKritis(depoId);
  const tab = TABS.find((t) => t.value === state.tab) ?? TABS[0];
  const pakaiTanggal = tab.value === "selesai" || tab.value === "batal";
  const { data, isLoading, error, refetch } = useResepList({
    depo_id: depoId ?? undefined,
    status: tab.status,
    tanggal: pakaiTanggal ? state.tanggal : undefined,
    q: state.q,
    jenis: state.jenis || undefined,
    page: Number(state.page),
  });

  useSocketEvent<{ no_resep: string }>(depoId ? `farmasi:${depoId}` : null, "resep:baru", (p) => {
    toast.info(`Resep baru masuk: ${p.no_resep}`);
    qc.invalidateQueries({ queryKey: farmasiKeys.all });
  });
  useSocketEvent(depoId ? `farmasi:${depoId}` : null, "resep:update", () => qc.invalidateQueries({ queryKey: farmasiKeys.all }));

  const columns: Column<Resep>[] = [
    {
      key: "waktu",
      header: "Waktu",
      className: "whitespace-nowrap",
      cell: (r) => (
        <div>
          <p className="tabular font-semibold">{jam(r.waktu_resep)}</p>
          <p className="text-xs text-muted">{pakaiTanggal ? tanggalSingkat(r.waktu_resep) : relatif(r.waktu_resep)}</p>
        </div>
      ),
    },
    {
      key: "no",
      header: "No. Resep",
      cell: (r) => (
        <div>
          <p className="flex items-center gap-1.5 font-bold">
            {r.is_cito ? <Siren className="size-4 text-danger" /> : null}
            {r.no_resep}
          </p>
          {r.antrean_kode && <p className="text-xs font-semibold text-info">Antrean {r.antrean_kode}</p>}
        </div>
      ),
    },
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div>
          <p className="font-semibold">{r.pasien_nama}</p>
          <p className="text-xs text-muted">{r.no_rm ? `RM ${r.no_rm}` : "Tanpa registrasi"}</p>
        </div>
      ),
    },
    { key: "dokter", header: "Dokter / Asal", hideOnMobile: true, cell: (r) => (<div><p>{r.dokter_nama ?? "-"}</p><p className="text-xs text-muted">{r.unit_asal_nama ?? "-"}</p></div>) },
    {
      key: "jenis",
      header: "Jenis",
      cell: (r) => (
        <div className="flex flex-wrap gap-1">
          <Badge tone={r.jenis === "IGD" ? "danger" : r.jenis === "RAWAT_INAP" ? "info" : "primary"}>{JENIS_RESEP_LABEL[r.jenis]}</Badge>
          {Number(r.racikan) ? <Badge tone="accent">Racikan</Badge> : null}
        </div>
      ),
    },
    { key: "item", header: "Item", align: "center", cell: (r) => r.jumlah_item },
    { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_RESEP} /> },
  ];

  return (
    <>
      <PageHeader
        title="Farmasi"
        description="Telaah, siapkan, dan serahkan obat sesuai standar pelayanan kefarmasian."
        actions={
          <>
            <ExportMenu dataset="resep" params={{ q: state.q, depo_id: depoId ?? undefined, status: tab.status, jenis: state.jenis || undefined, ...(pakaiTanggal ? { dari: state.tanggal, sampai: state.tanggal } : {}) }} />
            <Select
              className="w-64"
              value={depoId ?? ""}
              onChange={(e) => {
                const v = Number(e.target.value);
                setDepoId(v);
                try {
                  localStorage.setItem(DEPO_KEY, String(v));
                } catch {
                  /* abaikan */
                }
              }}
              options={depos.data ?? []}
            />
            <Link href="/farmasi/waktu-tunggu">
              <Button variant="outline" icon={<Gauge />}>
                Waktu Tunggu
              </Button>
            </Link>
            {can("farmasi.stok") && (
              <Link href="/farmasi/stok">
                <Button variant="outline" icon={<Boxes />}>
                  Stok
                </Button>
              </Link>
            )}
            {can("farmasi.serah", "farmasi.telaah") && (
              <Button icon={<ShoppingBag />} onClick={() => setBebasOpen(true)}>
                Penjualan Bebas
              </Button>
            )}
          </>
        }
      />

      {(kritis.data?.length ?? 0) > 0 && (
        <Alert tone="warning" className="mb-4" title={`${kritis.data!.length} obat FORNAS/formularium kosong atau kritis di depo ini`}>
          <span className="mr-2">
            {kritis.data!.slice(0, 5).map((k) => `${k.nama}${k.kekuatan ? ` ${k.kekuatan}` : ""} (${k.tingkat === "KOSONG" ? "kosong" : `sisa ${k.stok}`})`).join(", ")}
            {kritis.data!.length > 5 ? ", …" : ""}
          </span>
          <Link href="/farmasi/kekosongan?tab=kritis" className="inline-flex items-center gap-1 font-semibold underline">
            <PackageX className="size-4" /> Lihat & tindak lanjuti
          </Link>
        </Alert>
      )}

      <Card padded={false}>
        <div className="space-y-3 border-b border-border p-4">
          <Tabs variant="pill" value={tab.value} onValueChange={(v) => setState({ tab: v, page: "1" })} items={TABS.map((t) => ({ value: t.value, label: t.label }))} />
          <div className="flex flex-wrap items-center gap-3">
            <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="No. resep, nama, No. RM, nomor antrean" />
            <Select
              className="w-48"
              value={state.jenis}
              onChange={(e) => setState({ jenis: e.target.value, page: "1" })}
              options={[{ value: "", label: "Semua jenis" }, ...Object.entries(JENIS_RESEP_LABEL).map(([value, label]) => ({ value, label }))]}
            />
            {pakaiTanggal && <Input type="date" className="w-44" value={state.tanggal} onChange={(e) => setState({ tanggal: e.target.value, page: "1" })} />}
          </div>
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={isLoading || (!depoId && depos.isLoading)}
          error={error ? errorMessage(error) : depos.error ? errorMessage(depos.error) : null}
          onRetry={refetch}
          onRowClick={(r) => setOpenId(r.id)}
          onRowIntent={() => void muatResepDrawer()}
          rowClassName={(r) => cn(r.is_cito && !["DISERAHKAN", "BATAL"].includes(r.status) && "bg-danger-soft/60")}
          empty={
            !depoId ? (
              <EmptyState title="Tidak ada depo farmasi untuk Anda" description="Akun Anda belum ditugaskan ke depo farmasi (unit kerja), atau belum ada unit berjenis FARMASI. Hubungi Admin." />
            ) : (
              <EmptyState title="Tidak ada resep" description={tab.value === "baru" ? "Resep baru dari dokter akan muncul otomatis." : undefined} />
            )
          }
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>

      {drawerTerpasang && (
        <Suspense fallback={null}>
          <ResepDrawer resepId={openId} onOpenChange={(o) => !o && setOpenId(null)} />
        </Suspense>
      )}
      <PenjualanBebasModal open={bebasOpen} onOpenChange={setBebasOpen} depoId={depoId} onCreated={(id) => setOpenId(id)} />
    </>
  );
}
