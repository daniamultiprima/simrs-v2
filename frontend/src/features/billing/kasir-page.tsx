"use client";

/**
 * HALAMAN KASIR — daftar tagihan per status + drawer pembayaran.
 * Daftar ter-update otomatis (realtime) saat ada tagihan berubah di loket lain.
 */
import { exportExcel } from "@/lib/export-excel";
import Link from "next/link";
import { lazy, Suspense } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ClipboardList, FileSpreadsheet, PiggyBank, Receipt } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { ExportMenu } from "@/components/shared/export-menu";
import { useSocketEvent } from "@/hooks/use-socket";
import { errorMessage } from "@/lib/api";
import { rupiah, tanggalJam, toInputDate } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { billingKeys, STATUS_TAGIHAN, useTagihanList, type Tagihan } from "./api";
import { BadgePiutangJkn } from "./jkn-kasir-panel";
import { usePernah } from "@/hooks/use-pernah";
import { TombolShift } from "./shift-chip";

// PERFORMA: drawer tagihan (bayar, kontrak, item) dimuat lazy — diunduh saat kursor
// masuk ke baris / saat dibuka (termasuk tautan langsung ?tagihan=ID).
const muatTagihanDrawer = () => import("./tagihan-drawer");
const TagihanDrawer = lazy(() => muatTagihanDrawer().then((m) => ({ default: m.TagihanDrawer })));

const TABS = [
  { value: "FINAL", label: "Siap dibayar" },
  { value: "TERBUKA", label: "Masih terbuka" },
  { value: "LUNAS", label: "Lunas" },
];
const JENIS = { RJ: "Rawat Jalan", IGD: "IGD", RI: "Rawat Inap" } as const;

export function KasirPage() {
  const qc = useQueryClient();
  const [s, set] = useUrlState({ tab: "FINAL", q: "", page: "1", dari: "", sampai: "", jenis: "", tagihan: "" });
  const drawerTerpasang = usePernah(Boolean(s.tagihan));
  const lunas = s.tab === "LUNAS";
  const today = toInputDate();

  const { data, isLoading, error, refetch } = useTagihanList({
    status: s.tab,
    q: s.q || undefined,
    page: Number(s.page),
    jenis: s.jenis || undefined,
    // Tagihan belum lunas tampil tanpa batas tanggal (piutang), lunas default hari ini.
    tanggal: s.dari || (lunas ? today : undefined),
    tanggal_akhir: s.sampai || (lunas ? today : undefined),
  });

  useSocketEvent("kasir:all", "tagihan:update", () => qc.invalidateQueries({ queryKey: billingKeys.all }));

  const columns: Column<Tagihan>[] = [
    { key: "no", header: "No. Tagihan", cell: (t) => (<div><p className="tabular font-semibold">{t.no_tagihan}</p><p className="text-xs text-muted">{tanggalJam(t.created_at)}</p></div>) },
    {
      key: "pasien",
      header: "Pasien",
      cell: (t) => (
        <div className="min-w-0">
          <p className="truncate font-semibold">{t.pasien_nama ?? "-"}</p>
          <p className="text-xs text-muted">{t.no_rm ? `RM ${t.no_rm}` : t.no_resep ? `Resep bebas ${t.no_resep}` : ""}</p>
        </div>
      ),
    },
    { key: "layanan", header: "Layanan", hideOnMobile: true, cell: (t) => (<div><p>{t.kunjungan_jenis ? JENIS[t.kunjungan_jenis] : "Farmasi"}</p><p className="text-xs text-muted">{t.unit_nama ?? ""}</p></div>) },
    {
      key: "penjamin",
      header: "Penjamin",
      hideOnMobile: true,
      cell: (t) => (
        <div className="flex flex-col items-start gap-1">
          <Badge tone={t.penjamin_jenis === "UMUM" ? "neutral" : "primary"}>{t.penjamin_nama}</Badge>
          {/* Piutang JKN: status klaim dari modul klaim */}
          {t.penjamin_jenis === "BPJS" && t.kunjungan_id && <BadgePiutangJkn status={t.klaim_status} />}
        </div>
      ),
    },
    { key: "total", header: "Total", align: "right", className: "tabular", cell: (t) => rupiah(t.total) },
    { key: "sisa", header: lunas ? "Dibayar" : "Sisa", align: "right", className: "tabular font-bold", cell: (t) => rupiah(lunas ? t.dibayar : t.sisa) },
    { key: "status", header: "Status", cell: (t) => <Badge tone={STATUS_TAGIHAN[t.status].tone} dot>{STATUS_TAGIHAN[t.status].label}</Badge> },
  ];

  // Backend menambahkan total sisa seluruh hasil filter di meta.
  const sisaTotal = (data?.meta as { sisa?: number } | undefined)?.sisa;

  return (
    <>
      <PageHeader
        title="Kasir"
        description="Tagihan terbentuk otomatis dari pelayanan. Periksa, finalkan, lalu terima pembayaran."
        actions={
          <div className="flex flex-wrap gap-2">
          {/* Ekspor server: seluruh tagihan sesuai rentang tanggal (bukan hanya halaman tampil). */}
          <ExportMenu dataset="tagihan" params={{ q: s.q, dari: s.dari || (lunas ? today : ""), sampai: s.sampai || (lunas ? today : ""), status: s.tab }} label="Ekspor semua" size="md" />
          <Button
            variant="outline"
            icon={<FileSpreadsheet />}
            disabled={!data?.data.length}
            onClick={() =>
              data &&
              exportExcel({
                filename: `tagihan-${s.tab}`,
                sheets: [
                  {
                    name: "Tagihan",
                    title: "Daftar Tagihan (halaman tampil)",
                    columns: [
                      { header: "No. Tagihan", key: "no_tagihan", width: 22 },
                      { header: "No. Registrasi", key: "no_registrasi", width: 22 },
                      { header: "No. RM", key: "no_rm", width: 12 },
                      { header: "Pasien", key: "pasien_nama", width: 28 },
                      { header: "Penjamin", key: "penjamin_nama", width: 20 },
                      { header: "Status", key: "status", width: 12 },
                      { header: "Tanggal", key: "created_at", width: 18, format: "date" },
                      { header: "Total", key: "total", width: 16, format: "rupiah" },
                      { header: "Diskon", key: "diskon", width: 14, format: "rupiah" },
                      { header: "Ditanggung", key: "ditanggung", width: 16, format: "rupiah" },
                      { header: "Dibayar", key: "dibayar", width: 16, format: "rupiah" },
                      { header: "Sisa", key: "sisa", width: 16, format: "rupiah" },
                    ],
                    rows: data.data as unknown as Record<string, unknown>[],
                  },
                ],
              })
            }
          >
            Excel
          </Button>
          <Link href="/kasir/deposit">
            <Button variant="outline" icon={<PiggyBank />}>
              Deposit
            </Button>
          </Link>
          <Link href="/kasir/rekap">
            <Button variant="outline" icon={<ClipboardList />}>
              Rekap harian
            </Button>
          </Link>
          <TombolShift />
          </div>
        }
      />

      <Card padded={false}>
        <div className="px-4 pt-2">
          <Tabs value={s.tab} onValueChange={(tab) => set({ tab, page: "1" })} items={TABS} />
        </div>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="No. tagihan / No. RM / nama pasien" />
          <Select value={s.jenis} onChange={(e) => set({ jenis: e.target.value, page: "1" })} className="w-40" options={[{ value: "", label: "Semua layanan" }, { value: "RJ", label: "Rawat Jalan" }, { value: "IGD", label: "IGD" }, { value: "RI", label: "Rawat Inap" }, { value: "BEBAS", label: "Resep bebas" }]} />
          <div className="flex items-center gap-2">
            <Input type="date" value={s.dari || (lunas ? today : "")} onChange={(e) => set({ dari: e.target.value, page: "1" })} className="w-40" aria-label="Dari tanggal" />
            <span className="text-subtle">–</span>
            <Input type="date" value={s.sampai || (lunas ? today : "")} onChange={(e) => set({ sampai: e.target.value, page: "1" })} className="w-40" aria-label="Sampai tanggal" />
          </div>
          {!lunas && sisaTotal !== undefined && (
            <p className="ml-auto text-sm text-muted">
              Total sisa: <b className="tabular text-fg">{rupiah(sisaTotal)}</b>
            </p>
          )}
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(t) => t.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          onRowClick={(t) => set({ tagihan: String(t.id) })}
          onRowIntent={() => void muatTagihanDrawer()}
          empty={<EmptyState icon={<Receipt />} title={s.tab === "FINAL" ? "Tidak ada tagihan menunggu pembayaran" : "Tidak ada tagihan"} />}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>

      {drawerTerpasang && (
        <Suspense fallback={null}>
          <TagihanDrawer id={s.tagihan ? Number(s.tagihan) : null} onOpenChange={(o) => !o && set({ tagihan: "" })} />
        </Suspense>
      )}
    </>
  );
}
