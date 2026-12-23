"use client";

/**
 * REKAP KASIR / TUTUP SHIFT — total penerimaan per metode di satu tanggal.
 * Bisa dicetak langsung (tombol Cetak) sebagai lampiran setoran kas.
 */
import { exportExcel } from "@/lib/export-excel";
import Link from "next/link";
import { ArrowLeft, FileSpreadsheet, Printer } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { jam, rupiah, tanggalHari, toInputDate } from "@/lib/format";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { METODE_LABEL, useRekapKasir } from "./api";
import { GayaKertas } from "@/components/print/format-dokumen";

export function RekapKasirPage() {
  const { user } = useAuth();
  // Tutup shift per kasir: "Saya" = hanya transaksi akun ini (setoran pribadi); "Semua" = supervisor.
  const [s, set] = useUrlState({ tanggal: toInputDate(), kasir: "semua" });
  const { data, isLoading, error, refetch } = useRekapKasir(s.tanggal, s.kasir === "saya" && user ? Number(user.id) : undefined);
  const dep = data?.deposit;
  const pgo = data?.penggantian_obat;

  return (
    <div className="print:text-black">
      <GayaKertas kode="rekap-kasir" />
      <Link href="/kasir" className="no-print mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Kasir
      </Link>
      <PageHeader
        title="Rekap Kasir"
        description={tanggalHari(s.tanggal)}
        actions={
          <div className="no-print flex flex-wrap gap-2">
            <Input type="date" value={s.tanggal} onChange={(e) => set({ tanggal: e.target.value })} className="w-44" aria-label="Tanggal" />
            <Select
              value={s.kasir}
              onChange={(e) => set({ kasir: e.target.value })}
              className="w-40"
              aria-label="Kasir"
              options={[
                { value: "semua", label: "Semua kasir" },
                { value: "saya", label: "Transaksi saya" },
              ]}
            />
            <Button variant="outline" icon={<Printer />} onClick={() => window.print()}>
              Cetak
            </Button>
            <Button
              variant="outline"
              icon={<FileSpreadsheet />}
              disabled={!data?.transaksi.length && !data?.deposit?.transaksi.length}
              onClick={() =>
                data &&
                exportExcel({
                  filename: `rekap-kasir-${s.tanggal}`,
                  sheets: [
                    {
                      name: "Transaksi",
                      title: `Rekap Kasir ${tanggalHari(s.tanggal)}`,
                      columns: [
                        { header: "No. Kuitansi", key: "no_kwitansi", width: 22 },
                        { header: "Waktu", key: "waktu", width: 18, format: "date" },
                        { header: "No. Tagihan", key: "no_tagihan", width: 22 },
                        { header: "No. RM", key: "no_rm", width: 12 },
                        { header: "Pasien", key: "pasien_nama", width: 28 },
                        { header: "Metode", key: "metode_label", width: 12 },
                        { header: "Kasir", key: "kasir_nama", width: 20 },
                        { header: "Status", key: "status", width: 10 },
                        { header: "Jumlah", key: "jumlah", width: 16, format: "rupiah" },
                      ],
                      rows: data.transaksi.map((t) => ({ ...t, metode_label: METODE_LABEL[t.metode] ?? t.metode, status: t.dibatalkan_at ? "BATAL" : "SAH", jumlah: t.dibatalkan_at ? 0 : t.jumlah })),
                    },
                    {
                      name: "Per Metode",
                      title: `Ringkasan per metode — ${tanggalHari(s.tanggal)}`,
                      columns: [
                        { header: "Metode", key: "metode", width: 18 },
                        { header: "Jumlah", key: "jumlah", width: 18, format: "rupiah" },
                      ],
                      rows: data.per_metode.map((m) => ({ metode: METODE_LABEL[m.metode] ?? m.metode, jumlah: m.jumlah })),
                    },
                    {
                      name: "Deposit",
                      title: `Deposit / uang muka — ${tanggalHari(s.tanggal)}`,
                      columns: [
                        { header: "No. Transaksi", key: "no_transaksi", width: 22 },
                        { header: "Waktu", key: "waktu", width: 18, format: "date" },
                        { header: "No. RM", key: "no_rm", width: 12 },
                        { header: "Pasien", key: "pasien_nama", width: 28 },
                        { header: "Jenis", key: "jenis", width: 12 },
                        { header: "Metode", key: "metode", width: 12 },
                        { header: "Status", key: "status", width: 10 },
                        { header: "Jumlah", key: "jumlah", width: 16, format: "rupiah" },
                      ],
                      rows: (data.deposit?.transaksi ?? []) as unknown as Record<string, unknown>[],
                    },
                  ],
                })
              }
            >
              Excel
            </Button>
          </div>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Penerimaan tagihan" value={rupiah(data?.total)} hint={`${data?.jumlah_transaksi ?? 0} transaksi (tanpa pemakaian deposit)`} tone="success" />
        {dep && (dep.terima > 0 || dep.refund > 0 || dep.pakai > 0) && (
          <>
            <StatCard label="Deposit diterima" value={rupiah(dep.terima)} hint={dep.refund ? `Dikembalikan ${rupiah(dep.refund)}` : "Uang muka pasien"} tone="primary" />
            {dep.pakai > 0 && <StatCard label="Dibayar dari deposit" value={rupiah(dep.pakai)} hint="Bukan uang masuk hari ini" tone="info" />}
          </>
        )}
        {pgo && pgo.total > 0 && <StatCard label="Penggantian obat JKN dibayar" value={rupiah(pgo.total)} hint={`Kas keluar · tunai ${rupiah(pgo.tunai)} · transfer ${rupiah(pgo.transfer)}`} tone="warning" />}
        {((dep && (dep.terima > 0 || dep.refund > 0 || dep.pakai > 0)) || (pgo && pgo.total > 0)) && (
          <StatCard label="Penerimaan bersih" value={rupiah(data?.total_kas)} hint="Tagihan + deposit masuk − pengembalian deposit − penggantian obat" tone="success" />
        )}
        {(data?.per_metode ?? []).map((m) => (
          <StatCard key={m.metode} label={METODE_LABEL[m.metode]} value={rupiah(m.jumlah)} tone="primary" />
        ))}
      </div>

      <Card padded={false}>
        <DataTable
          rows={data?.transaksi}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          rowClassName={(r) => (r.dibatalkan_at ? "opacity-60" : undefined)}
          columns={[
            { key: "jam", header: "Jam", className: "tabular w-20", cell: (r) => jam(r.waktu) },
            { key: "kw", header: "No. Kuitansi", className: "tabular", cell: (r) => <span className={r.dibatalkan_at ? "line-through" : ""}>{r.no_kwitansi}</span> },
            { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama ?? "-"}</p><p className="text-xs text-muted">{r.no_tagihan}</p></div>) },
            { key: "metode", header: "Metode", cell: (r) => METODE_LABEL[r.metode] },
            { key: "kasir", header: "Kasir", hideOnMobile: true, cell: (r) => r.kasir_nama },
            { key: "status", header: "", cell: (r) => (r.dibatalkan_at ? <Badge tone="danger">Batal</Badge> : null) },
            { key: "jumlah", header: "Jumlah", align: "right", className: "tabular font-semibold", cell: (r) => rupiah(r.jumlah) },
          ]}
        />
      </Card>

      {pgo && pgo.transaksi.length > 0 && (
        <Card padded={false} className="mt-6">
          <div className="border-b border-border p-4">
            <p className="font-semibold">Kas keluar — penggantian obat JKN</p>
            <p className="text-sm text-muted">Pengembalian biaya obat FORNAS/formularium yang dibeli pasien di luar karena kosong (dijurnal otomatis: Dr Beban penggantian obat / Cr Kas).</p>
          </div>
          <DataTable
            rows={pgo.transaksi}
            rowKey={(r) => r.id}
            columns={[
              { key: "jam", header: "Jam", className: "tabular w-20", cell: (r) => jam(r.waktu) },
              { key: "no", header: "No. bukti", className: "tabular", cell: (r) => r.no_bukti },
              { key: "pasien", header: "Pasien / obat", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama ?? "-"}</p><p className="text-xs text-muted">{r.barang_nama} · diterima {r.penerima}</p></div>) },
              { key: "metode", header: "Metode", cell: (r) => (r.metode === "TRANSFER" ? `Transfer${r.referensi ? ` · ${r.referensi}` : ""}` : "Tunai") },
              { key: "kasir", header: "Kasir", hideOnMobile: true, cell: (r) => r.kasir_nama ?? "-" },
              { key: "jumlah", header: "Jumlah", align: "right", className: "tabular font-semibold text-danger", cell: (r) => `− ${rupiah(r.jumlah)}` },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
