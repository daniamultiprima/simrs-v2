"use client";

/**
 * RINGKASAN LOGISTIK — angka kunci yang perlu ditindaklanjuti hari ini.
 * Sengaja berupa kartu angka (bukan grafik): tiap angka adalah "pekerjaan"
 * yang bisa diklik langsung menuju daftar terkait.
 */
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ClipboardList, FilePlus2, PackageCheck, ReceiptText, ShoppingCart, Warehouse, Wrench, Gauge, type LucideIcon } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah } from "@/lib/format";
import { cn } from "@/lib/cn";
import { PageHeader, Card, CardHeader } from "@/components/ui/card";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import type { Faktur, RingkasanLogistik } from "./api";
import { STATUS_FAKTUR } from "./ui";

type Tile = { label: string; value: string; hint?: string; href: string; icon: LucideIcon; tone: "primary" | "warning" | "danger" | "info" | "success" };

function TileCard({ t }: { t: Tile }) {
  const toneCls = {
    primary: "bg-primary-soft text-primary-700 dark:text-primary-300",
    warning: "bg-warning-soft text-warning",
    danger: "bg-danger-soft text-danger",
    info: "bg-info-soft text-info",
    success: "bg-success-soft text-success",
  }[t.tone];
  return (
    <Link href={t.href} className="group rounded-2xl border border-border bg-surface p-5 shadow-soft transition-colors hover:border-primary-300">
      <div className="flex items-start gap-4">
        <div className={cn("grid size-11 shrink-0 place-items-center rounded-xl [&_svg]:size-5", toneCls)}>
          <t.icon />
        </div>
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-muted">{t.label}</p>
          <p className="tabular mt-0.5 text-2xl font-extrabold tracking-tight text-fg">{t.value}</p>
          {t.hint && <p className="mt-0.5 text-xs text-subtle">{t.hint}</p>}
        </div>
      </div>
    </Link>
  );
}

export function LogistikDashboardPage() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["logistik", "ringkasan"], queryFn: () => api.get<RingkasanLogistik>("/logistik/ringkasan"), refetchInterval: 60_000 });
  const faktur = useQuery({ queryKey: ["logistik", "faktur-tempo"], queryFn: () => api.list<Faktur>("/logistik/faktur", { jatuh_tempo_hari: 14, limit: 8 }) });

  if (error) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const d = data;
  const tiles: Tile[] = d
    ? [
        { label: "PR menunggu persetujuan", value: angka(d.pr_menunggu), hint: `${angka(d.pr_siap_po)} PR disetujui siap dibuatkan PO`, href: "/logistik/persetujuan", icon: FilePlus2, tone: d.pr_menunggu ? "warning" : "primary" },
        { label: "PO terbuka", value: angka(d.po_terbuka), hint: `Nilai ${rupiah(d.po_nilai)}`, href: "/logistik/po?status=DITERBITKAN,SEBAGIAN", icon: ShoppingCart, tone: "info" },
        { label: "Sisa utang pemasok", value: rupiah(d.sisa_hutang), hint: `${angka(d.faktur_lewat_tempo)} lewat jatuh tempo · ${angka(d.faktur_minggu_ini)} jatuh tempo 7 hari`, href: "/logistik/penerimaan?tab=faktur", icon: ReceiptText, tone: d.faktur_lewat_tempo ? "danger" : "primary" },
        { label: "Permintaan unit", value: angka(d.permintaan_unit_menunggu_setuju + d.permintaan_unit_menunggu_distribusi), hint: `${angka(d.permintaan_unit_menunggu_setuju)} menunggu setuju · ${angka(d.permintaan_unit_menunggu_distribusi)} siap dikirim`, href: "/logistik/permintaan-unit", icon: ClipboardList, tone: d.permintaan_unit_menunggu_distribusi ? "warning" : "primary" },
        { label: "Stok gudang di bawah minimum", value: angka(d.stok_di_bawah_minimum), hint: "Gudang umum", href: "/logistik/perencanaan", icon: Warehouse, tone: d.stok_di_bawah_minimum ? "danger" : "success" },
        { label: "Kalibrasi alat jatuh tempo", value: angka(d.kalibrasi_jatuh_tempo), hint: "≤ 30 hari / kedaluwarsa / belum pernah", href: "/alat?kalibrasi=jatuh_tempo", icon: Gauge, tone: d.kalibrasi_jatuh_tempo ? "danger" : "success" },
        { label: "Perbaikan alat terbuka", value: angka(d.wo_terbuka), href: "/alat/perbaikan", icon: Wrench, tone: d.wo_terbuka ? "warning" : "success" },
        { label: "Penerimaan barang", value: "Terima", hint: "Catat barang datang dari PO", href: "/logistik/penerimaan", icon: PackageCheck, tone: "primary" },
      ]
    : [];

  return (
    <>
      <PageHeader title="Ringkasan Logistik" description="Pengadaan, gudang, permintaan unit, dan pemeliharaan alat — yang perlu ditindaklanjuti." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {isLoading ? Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />) : tiles.map((t) => <TileCard key={t.label} t={t} />)}
      </div>

      <Card className="mt-6">
        <CardHeader title="Faktur jatuh tempo ≤ 14 hari" description="Koordinasikan dengan keuangan untuk pembayaran tepat waktu." icon={<AlertTriangle />} />
        {faktur.data?.data.length ? (
          <ul className="divide-y divide-border">
            {faktur.data.data.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span className="min-w-0">
                  <b>{f.pemasok_nama}</b> <span className="text-muted">· {f.no_faktur}</span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="tabular font-semibold">{rupiah(f.sisa)}</span>
                  {f.hari_ke_jatuh_tempo < 0 ? <Badge tone="danger">Lewat {Math.abs(f.hari_ke_jatuh_tempo)} hari</Badge> : <Badge tone="warning">{f.hari_ke_jatuh_tempo} hari lagi</Badge>}
                  <StatusBadge status={f.status} map={STATUS_FAKTUR} />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{faktur.isLoading ? "Memuat..." : "Tidak ada faktur yang mendekati jatuh tempo."}</p>
        )}
      </Card>
    </>
  );
}
