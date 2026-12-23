"use client";

/**
 * MONITORING PEMBAYARAN ONLINE — daftar transaksi QRIS / payment gateway untuk kasir & keuangan:
 * menunggu, lunas (dengan no. kuitansi), kedaluwarsa, dan yang PERLU DITINJAU (dana diterima
 * tetapi tidak bisa dicatat otomatis — mis. nominal berbeda / tagihan sudah dibayar cara lain).
 */
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, Printer, QrCode, RefreshCw } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useSocketEvent } from "@/hooks/use-socket";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { rupiah, tanggalJam } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { NAMA_PROVIDER, SINGKAT_METODE_PG, STATUS_PG, pgKeys, useAksiPG, useDaftarPG, type StatusPG, type TransaksiPG } from "./api";

const STATUS_OPSI = [{ value: "", label: "Semua status" }, ...Object.entries(STATUS_PG).map(([value, s]) => ({ value, label: s.label }))];

export function MonitorPembayaranOnlinePage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const confirm = useConfirm();
  const aksi = useAksiPG();
  const [s, set] = useUrlState({ status: "", provider: "", tanggal: "" });
  const { data, isLoading, error, refetch } = useDaftarPG({ status: s.status || undefined, provider: s.provider || undefined, tanggal: s.tanggal || undefined });
  useSocketEvent("kasir:all", "pembayaran-online:update", () => qc.invalidateQueries({ queryKey: pgKeys.all }));

  const run = async (path: string, pesan: string) => {
    try {
      const r = await aksi.mutateAsync({ path });
      toast.success(`${pesan} — ${STATUS_PG[r.status].label}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const tinjau = data?.filter((t) => t.status === "PERLU_TINJAU").length ?? 0;

  const columns: Column<TransaksiPG>[] = [
    { key: "waktu", header: "Waktu", cell: (t) => (<div><p className="tabular">{tanggalJam(t.created_at)}</p><p className="text-xs text-muted">{t.order_id}</p></div>) },
    { key: "pasien", header: "Pasien / Tagihan", cell: (t) => (<div className="min-w-0"><p className="truncate font-semibold">{t.pasien_nama ?? "-"}</p><p className="text-xs text-muted">{t.no_tagihan}{t.no_rm ? ` · RM ${t.no_rm}` : ""}</p></div>) },
    { key: "provider", header: "Penyedia", hideOnMobile: true, cell: (t) => (<div><p>{NAMA_PROVIDER[t.provider]}</p><p className="text-xs text-muted">{SINGKAT_METODE_PG[t.metode]}{t.saluran ? ` · ${t.saluran}` : ""} · {t.sumber === "PORTAL" ? "Portal pasien" : t.dibuat_oleh_nama ?? "Kasir"}</p></div>) },
    { key: "jumlah", header: "Jumlah", align: "right", className: "tabular font-bold", cell: (t) => rupiah(t.jumlah) },
    {
      key: "status",
      header: "Status",
      cell: (t) => (
        <div className="max-w-xs">
          <Badge tone={STATUS_PG[t.status as StatusPG].tone} dot>{STATUS_PG[t.status as StatusPG].label}</Badge>
          {t.no_kwitansi && <p className="mt-0.5 text-xs text-muted">Kuitansi {t.no_kwitansi}</p>}
          {t.catatan && t.status !== "DIBAYAR" && <p className="mt-0.5 text-xs text-danger">{t.catatan}</p>}
        </div>
      ),
    },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (t) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {t.pembayaran_id && (
            <Button variant="ghost" size="icon-sm" aria-label="Cetak kuitansi" onClick={() => window.open(`/cetak/kwitansi/${t.pembayaran_id}`, "_blank", "noopener")}>
              <Printer />
            </Button>
          )}
          {(t.status === "MENUNGGU" || t.status === "DIBAYAR") && can("kasir.bayar") && (
            <Button variant="ghost" size="icon-sm" aria-label="Cek status ke penyedia" onClick={() => run(`/payment-gateway/transaksi/${t.id}/cek`, "Status diperbarui")}>
              <RefreshCw />
            </Button>
          )}
          {t.status === "MENUNGGU" && can("kasir.bayar") && (
            <Button
              variant="danger-ghost"
              size="icon-sm"
              aria-label="Batalkan"
              onClick={async () => {
                if (await confirm({ title: `Batalkan ${t.order_id}?`, description: "QR / tautan tidak bisa dipakai lagi. Bila sudah terlanjur dibayar, pembayaran tetap tercatat.", tone: "danger", confirmText: "Batalkan" }))
                  await run(`/payment-gateway/transaksi/${t.id}/batal`, "Dibatalkan");
              }}
            >
              <Ban />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader title="Pembayaran Online" description="Transaksi QRIS, virtual account & payment gateway (Midtrans, Xendit, Stripe, bank SNAP BI). Lunas tercatat otomatis sebagai pembayaran kasir metode “Pembayaran Online”." />
      {tinjau > 0 && (
        <Alert tone="danger" title={`${tinjau} transaksi perlu ditinjau`} className="mb-4">
          Dana sudah diterima penyedia pembayaran tetapi tidak dapat dicatat otomatis. Periksa di dashboard penyedia, lalu lakukan refund atau pencatatan manual sesuai prosedur keuangan.
        </Alert>
      )}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select value={s.status} onChange={(e) => set({ status: e.target.value })} className="w-48" options={STATUS_OPSI} aria-label="Status" />
          <Select value={s.provider} onChange={(e) => set({ provider: e.target.value })} className="w-40" options={[{ value: "", label: "Semua penyedia" }, ...Object.entries(NAMA_PROVIDER).map(([value, label]) => ({ value, label }))]} aria-label="Penyedia" />
          <Input type="date" value={s.tanggal} onChange={(e) => set({ tanggal: e.target.value })} className="w-40" aria-label="Tanggal" />
          <p className="ml-auto text-xs text-muted">Tanpa tanggal: 31 hari terakhir (maks. 200 baris).</p>
        </div>
        <DataTable
          columns={columns}
          rows={data}
          rowKey={(t) => t.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          empty={<EmptyState icon={<QrCode />} title="Belum ada transaksi pembayaran online" />}
        />
      </Card>
    </>
  );
}
