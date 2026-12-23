"use client";

/**
 * REKAP MCU PER PERUSAHAAN — ringkasan kelaikan kerja & temuan (obesitas,
 * hipertensi, lab abnormal) untuk laporan ke klien, dapat diunduh Excel.
 */
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Download } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { KESIMPULAN, STATUS_MCU, type RekapMcu } from "./api";

type Row = RekapMcu["rows"][number];

export function RekapMcuPage() {
  const d = new Date();
  const [f, setF] = useUrlState({ penjamin_id: "", dari: toInputDate(new Date(d.getFullYear(), d.getMonth(), 1)), sampai: toInputDate(d) });
  const valid = Boolean(f.dari && f.sampai && f.sampai >= f.dari);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["mcu", "rekap", f],
    queryFn: ({ signal }) => api.get<RekapMcu>("/mcu/rekap", { penjamin_id: f.penjamin_id || undefined, dari: f.dari, sampai: f.sampai }, signal),
    enabled: valid,
  });
  const r = data?.ringkasan;
  const pct = (n: number) => (r?.total ? `${Math.round((n / r.total) * 100)}%` : "0%");

  const unduh = () => {
    if (!data) return;
    exportExcel({
      filename: `rekap-mcu-${f.dari}-${f.sampai}`,
      sheets: [
        {
          name: "Peserta",
          title: "REKAP HASIL MEDICAL CHECK UP",
          subtitle: `Periode ${tanggal(f.dari)} – ${tanggal(f.sampai)} · ${data.rows[0]?.penjamin_nama && f.penjamin_id ? data.rows[0].penjamin_nama : "Semua perusahaan"}`,
          columns: [
            { header: "No. MCU", key: "no_mcu", width: 18 },
            { header: "Tanggal", key: "tanggal", width: 12, format: "date" },
            { header: "NIP", key: "nip_karyawan", width: 12 },
            { header: "Nama", key: "pasien_nama", width: 28 },
            { header: "L/P", key: "jenis_kelamin", width: 5 },
            { header: "Umur", key: "umur", width: 6, format: "number" },
            { header: "Bagian", key: "bagian", width: 16 },
            { header: "Jabatan", key: "jabatan", width: 16 },
            { header: "Perusahaan", key: "penjamin_nama", width: 22 },
            { header: "Paket", key: "paket_nama", width: 20 },
            { header: "IMT", key: "imt", width: 7, format: "number" },
            { header: "TD", key: "td", width: 9 },
            { header: "Lab abnormal", key: "jumlah_lab_abnormal", width: 11, format: "number" },
            { header: "Kesimpulan", key: "kesimpulan_label", width: 22 },
            { header: "Saran", key: "saran", width: 40 },
          ],
          rows: data.rows.map((x) => ({ ...x, kesimpulan_label: x.kesimpulan ? KESIMPULAN[x.kesimpulan].label : STATUS_MCU[x.status].label })),
        },
        {
          name: "Ringkasan",
          title: "RINGKASAN",
          columns: [{ header: "Indikator", key: "k", width: 32 }, { header: "Jumlah", key: "v", width: 10, format: "number" }],
          rows: [
            { k: "Total peserta", v: data.ringkasan.total },
            { k: "Selesai", v: data.ringkasan.selesai },
            ...(Object.keys(KESIMPULAN) as (keyof typeof KESIMPULAN)[]).map((k) => ({ k: KESIMPULAN[k].label, v: data.ringkasan[k] })),
            { k: "IMT ≥ 27 (obesitas)", v: data.ringkasan.imt_obesitas },
            { k: "Tekanan darah ≥ 140/90", v: data.ringkasan.hipertensi },
          ],
        },
      ],
    }).catch((e) => toast.error(errorMessage(e)));
  };

  const columns: Column<Row>[] = [
    { key: "no", header: "No. MCU", cell: (x) => <div><p className="font-mono text-xs font-semibold">{x.no_mcu}</p><p className="text-xs text-muted">{tanggal(x.tanggal)}</p></div> },
    { key: "nama", header: "Peserta", cell: (x) => <div><p className="font-semibold">{x.pasien_nama}</p><p className="text-xs text-muted">{x.jenis_kelamin} · {x.umur} th{x.bagian && ` · ${x.bagian}`}</p></div> },
    { key: "perusahaan", header: "Perusahaan", cell: (x) => x.penjamin_nama, hideOnMobile: true },
    { key: "imt", header: "IMT", align: "right", cell: (x) => <span className={x.imt != null && x.imt >= 27 ? "font-semibold text-danger" : ""}>{x.imt ?? "-"}</span> },
    { key: "td", header: "TD", cell: (x) => x.td ?? "-" },
    { key: "lab", header: "Lab abnormal", align: "center", cell: (x) => (x.jumlah_lab_abnormal ? <Badge tone="warning">{x.jumlah_lab_abnormal}</Badge> : "-") },
    { key: "kesimpulan", header: "Kesimpulan", cell: (x) => (x.kesimpulan ? <Badge tone={KESIMPULAN[x.kesimpulan].tone}>{KESIMPULAN[x.kesimpulan].label}</Badge> : <StatusBadge status={x.status} map={STATUS_MCU} />) },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rekap MCU"
        description="Ringkasan hasil medical check up per perusahaan & periode."
        breadcrumb={
          <Link href="/mcu" className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft className="size-3.5" /> Medical Check Up
          </Link>
        }
        actions={
          <Button variant="outline" icon={<Download />} disabled={!data?.rows.length} onClick={unduh}>
            Unduh Excel
          </Button>
        }
      />
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Perusahaan" className="w-72">
            <Combobox<number> endpoint="/master/penjamin/options" value={f.penjamin_id ? Number(f.penjamin_id) : null} onChange={(v) => setF({ penjamin_id: v ? String(v) : "" })} placeholder="Semua perusahaan" />
          </Field>
          <Field label="Dari" className="w-44">
            <Input type="date" value={f.dari} max={f.sampai} onChange={(e) => setF({ dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-44">
            <Input type="date" value={f.sampai} min={f.dari} onChange={(e) => setF({ sampai: e.target.value })} />
          </Field>
        </div>
      </Card>
      {r && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Total peserta" value={angka(r.total)} hint={`${angka(r.selesai)} selesai`} />
          <StatCard label="Fit (termasuk dengan catatan)" value={angka(r.FIT + r.FIT_CATATAN)} hint={pct(r.FIT + r.FIT_CATATAN)} tone="success" />
          <StatCard label="Temporary unfit / unfit" value={angka(r.TEMPORARY_UNFIT + r.UNFIT)} hint={pct(r.TEMPORARY_UNFIT + r.UNFIT)} tone="danger" />
          <StatCard label="Obesitas · Hipertensi" value={`${angka(r.imt_obesitas)} · ${angka(r.hipertensi)}`} hint="IMT ≥ 27 · TD ≥ 140/90" tone="warning" />
        </div>
      )}
      <Card padded={false}>
        <DataTable columns={columns} rows={data?.rows} rowKey={(x) => x.id} loading={isLoading && valid} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState title="Tidak ada peserta pada periode ini" />} />
      </Card>
    </div>
  );
}
