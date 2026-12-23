"use client";

/** UNIT COST LAYANAN — bahan penyusunan tarif berbasis biaya (Permenkes 6/2026 Ps. 72). */
import { Calculator } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { angka } from "@/lib/format";
import { useAkt } from "./api";
import { ExportPrint, PeriodeFilter, presetPeriode, Rp } from "./components";

type UC = {
  total_beban: number; total_overhead: number; dasar_alokasi: string;
  unit: { unit_id: number; unit_nama: string; biaya_langsung: number; alokasi_overhead: number; total_biaya: number; pendapatan: number }[];
  layanan: { layanan_id: number; unit_nama: string; kode: string; nama: string; kategori: string; volume: number; total_biaya: number; unit_cost: number; tarif_berlaku: number; selisih: number; margin_persen: number | null }[];
};

export function UnitCostPage() {
  const awal = presetPeriode("tahun");
  const [s, setS] = useUrlState({ dari: awal.dari, sampai: awal.sampai });
  const { data, isLoading } = useAkt<UC>("/unit-cost", s);
  return (
    <>
      <PageHeader title="Unit Cost & Tarif" description="Perhitungan biaya satuan layanan dengan metode distribusi biaya (activity-based sederhana) sebagai dasar usulan tarif." actions={<PeriodeFilter dari={s.dari} sampai={s.sampai} onChange={(v) => setS(v)} />} />
      {isLoading || !data ? <Spinner /> : (
        <div className="space-y-6">
          <Alert tone="info" title="Cara membaca">
            Biaya langsung = beban yang dijurnal dengan unit (pusat biaya). Overhead (beban tanpa unit) dibagi ke unit penghasil berdasarkan {data.dasar_alokasi === "PENDAPATAN" ? "porsi pendapatan" : "nilai tindakan"}, lalu ke layanan berdasarkan nilai relatif (volume × tarif). Tandai unit pada jurnal beban agar hasil makin akurat.
          </Alert>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Total beban periode" value={<Rp v={data.total_beban} />} />
            <StatCard label="Overhead dialokasikan" value={<Rp v={data.total_overhead} />} tone="warning" />
            <StatCard label="Layanan dihitung" value={angka(data.layanan.length)} tone="info" icon={<Calculator />} />
          </div>
          <Card padded={false}>
            <CardHeader className="p-4 pb-0" title="Biaya per unit" />
            <DataTable rows={data.unit} rowKey={(u) => u.unit_id} columns={[
              { key: "u", header: "Unit", cell: (u) => u.unit_nama },
              { key: "bl", header: "Biaya langsung", align: "right", cell: (u) => <Rp v={u.biaya_langsung} /> },
              { key: "oh", header: "Alokasi overhead", align: "right", cell: (u) => <Rp v={u.alokasi_overhead} /> },
              { key: "tb", header: "Total biaya", align: "right", cell: (u) => <Rp v={u.total_biaya} bold /> },
              { key: "pd", header: "Pendapatan", align: "right", cell: (u) => <Rp v={u.pendapatan} /> },
            ]} />
          </Card>
          <Card padded={false}>
            <CardHeader className="p-4 pb-0" title="Unit cost per layanan vs tarif berlaku" actions={<ExportPrint filename={`unit-cost-${s.dari}-${s.sampai}`} sheets={() => [{ name: "Unit Cost", title: "Unit Cost Layanan", subtitle: `${s.dari} s.d. ${s.sampai}`, columns: [{ header: "Unit", key: "unit_nama" }, { header: "Kode", key: "kode" }, { header: "Layanan", key: "nama", width: 40 }, { header: "Volume", key: "volume", format: "number" }, { header: "Total biaya", key: "total_biaya", format: "rupiah" }, { header: "Unit cost", key: "unit_cost", format: "rupiah" }, { header: "Tarif", key: "tarif_berlaku", format: "rupiah" }, { header: "Margin %", key: "margin_persen", format: "number" }], rows: data.layanan }]} />} />
            <DataTable rows={data.layanan} rowKey={(l) => `${l.unit_nama}-${l.layanan_id}`} columns={[
              { key: "l", header: "Layanan", cell: (l) => <div><p><span className="tabular text-xs text-subtle">{l.kode}</span> {l.nama}</p><p className="text-xs text-muted">{l.unit_nama}</p></div> },
              { key: "v", header: "Volume", align: "right", cell: (l) => angka(l.volume) },
              { key: "uc", header: "Unit cost", align: "right", cell: (l) => <Rp v={l.unit_cost} bold /> },
              { key: "t", header: "Tarif berlaku", align: "right", cell: (l) => <Rp v={l.tarif_berlaku} /> },
              { key: "m", header: "Margin", align: "right", cell: (l) => l.margin_persen == null ? "-" : <Badge tone={l.margin_persen < 0 ? "danger" : l.margin_persen < 10 ? "warning" : "success"}>{angka(l.margin_persen, 1)}%</Badge> },
            ]} empty={<p className="py-8 text-center text-sm text-muted">Belum ada tindakan pada periode ini.</p>} />
          </Card>
        </div>
      )}
    </>
  );
}
