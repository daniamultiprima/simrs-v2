"use client";

/**
 * HALAMAN DEPOSIT PASIEN — terima uang muka, lihat saldo & riwayat per pasien, dan
 * persetujuan pengembalian (refund) deposit oleh petugas lain (izin kasir.deposit_setuju).
 */
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, Check, PiggyBank, Printer, X } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { useSocketEvent } from "@/hooks/use-socket";
import { useQueryClient } from "@tanstack/react-query";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Tabs } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { depositKeys, useDepositAction, useDepositList, type DepositTrx } from "./api";
import { DepositRingkas, JENIS_DEPOSIT, STATUS_DEPOSIT } from "./deposit-ui";

const openPrint = (path: string) => window.open(path, "_blank", "noopener");

export function DepositPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const action = useDepositAction();
  const [s, set] = useUrlState({ tab: "riwayat", pasien: "", tanggal: toInputDate() });
  const pasienId = s.pasien ? Number(s.pasien) : null;
  const menunggu = s.tab === "menunggu";
  const { data, isLoading, error, refetch } = useDepositList(menunggu ? { status: "MENUNGGU", jenis: "REFUND" } : { tanggal: s.tanggal || undefined });
  const { data: antrean } = useDepositList({ status: "MENUNGGU", jenis: "REFUND" });
  useSocketEvent("kasir:all", "deposit:update", () => qc.invalidateQueries({ queryKey: depositKeys.all }));

  const putuskan = async (t: DepositTrx, setuju: boolean) => {
    if (setuju) {
      const r = await confirm({
        title: `Setujui pengembalian ${rupiah(t.jumlah)}?`,
        description: `${t.pasien_nama} (RM ${t.no_rm}) · ${t.metode}${t.keterangan ? ` · ${t.keterangan}` : ""}. Uang dibayarkan kepada pasien setelah disetujui.`,
        confirmText: "Setujui",
      });
      if (!r) return;
    }
    const r = setuju ? true : await confirm({ title: `Tolak pengembalian ${t.no_transaksi}?`, tone: "danger", reason: true, reasonLabel: "Alasan penolakan", confirmText: "Tolak" });
    if (!r) return;
    try {
      await action.mutateAsync({
        method: "post",
        path: `/billing/deposit/${t.id}/${setuju ? "setujui" : "tolak"}`,
        body: setuju ? {} : { alasan: (r as { reason: string }).reason },
      });
      toast.success(setuju ? `Pengembalian ${t.no_transaksi} disetujui` : `Pengembalian ${t.no_transaksi} ditolak`);
      if (setuju) openPrint(`/cetak/deposit/${t.id}`);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <>
      <Link href="/kasir" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Kasir
      </Link>
      <PageHeader title="Deposit Pasien" description="Uang muka pasien (terutama rawat inap): terima, pakai saat membayar tagihan, dan kembalikan sisa dengan persetujuan." />

      <Card className="mb-6">
        <Field label="Pasien" hint="Cari nama / No. RM untuk melihat saldo, menerima deposit, atau mengajukan pengembalian.">
          <Combobox<number>
            endpoint="/pasien/options"
            minChars={2}
            value={pasienId}
            onChange={(v) => set({ pasien: v ? String(v) : "" })}
            placeholder="Cari nama / No. RM"
            className="sm:max-w-md"
          />
        </Field>
        {pasienId && (
          <div className="mt-4">
            <DepositRingkas pasienId={pasienId} />
          </div>
        )}
      </Card>

      <Card padded={false}>
        <div className="px-4 pt-2">
          <Tabs
            value={s.tab}
            onValueChange={(tab) => set({ tab })}
            items={[
              { value: "riwayat", label: "Transaksi" },
              { value: "menunggu", label: `Menunggu persetujuan${antrean?.length ? ` (${antrean.length})` : ""}` },
            ]}
          />
        </div>
        {!menunggu && (
          <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
            <Input type="date" value={s.tanggal} onChange={(e) => set({ tanggal: e.target.value })} className="w-44" aria-label="Tanggal" />
          </div>
        )}
        <DataTable
          rows={data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          onRowClick={(r) => set({ pasien: String(r.pasien_id) })}
          rowClassName={(r) => (r.status === "BATAL" || r.status === "DITOLAK" ? "opacity-60" : undefined)}
          empty={<EmptyState icon={<PiggyBank />} title={menunggu ? "Tidak ada pengembalian yang menunggu persetujuan" : "Belum ada transaksi deposit"} />}
          columns={[
            { key: "waktu", header: "Waktu", className: "tabular w-36", cell: (r) => tanggalJam(r.waktu) },
            {
              key: "no",
              header: "No. Transaksi",
              cell: (r) => (
                <div>
                  <p className="tabular font-semibold">{r.no_transaksi}</p>
                  <p className="text-xs text-muted">
                    {JENIS_DEPOSIT[r.jenis]}
                    {r.metode ? ` · ${r.metode}` : ""}
                    {r.no_tagihan ? ` · ${r.no_tagihan}` : ""}
                  </p>
                </div>
              ),
            },
            { key: "pasien", header: "Pasien", cell: (r) => (<div className="min-w-0"><p className="truncate font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}</p></div>) },
            { key: "oleh", header: "Petugas", hideOnMobile: true, cell: (r) => (<div><p>{r.dibuat_nama}</p>{r.keterangan && <p className="text-xs text-muted">{r.keterangan}</p>}</div>) },
            { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_DEPOSIT[r.status].tone}>{STATUS_DEPOSIT[r.status].label}</Badge> },
            { key: "jumlah", header: "Jumlah", align: "right", className: "tabular font-semibold", cell: (r) => rupiah(r.jumlah) },
            {
              key: "aksi",
              header: "",
              cell: (r) => (
                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  {r.jenis !== "PAKAI" && r.status !== "BATAL" && (
                    <Button variant="ghost" size="icon-sm" aria-label={`Cetak bukti ${r.no_transaksi}`} onClick={() => openPrint(`/cetak/deposit/${r.id}`)}>
                      <Printer />
                    </Button>
                  )}
                  {r.status === "MENUNGGU" && can("kasir.deposit_setuju") && (
                    <>
                      <Button size="sm" variant="success" icon={<Check />} onClick={() => putuskan(r, true)}>
                        Setujui
                      </Button>
                      <Button size="sm" variant="danger-ghost" icon={<X />} onClick={() => putuskan(r, false)}>
                        Tolak
                      </Button>
                    </>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>
    </>
  );
}
