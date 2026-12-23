"use client";

/**
 * ICU / HCU — daftar pasien intensif aktif: NEWS2 terakhir, dukungan napas, vasoaktif,
 * SOFA/APACHE II terakhir, balans cairan hari flowsheet berjalan (07.00 →). Klik → flowsheet.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, HeartPulse, RefreshCw, Wind } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { relatif, umur } from "@/lib/format";
import { cn } from "@/lib/cn";
import { PageHeader, Card, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { ExportMenu } from "@/components/shared/export-menu";
import { LABEL_DUKUNGAN, fmt, usePasienIcu, type PasienIcu } from "./api";

const newsTone = (n: number | null) => (n === null ? "neutral" : n >= 7 ? "danger" : n >= 5 ? "warning" : "success");

export function IcuPage() {
  const router = useRouter();
  const { data, isLoading, error, refetch, isFetching } = usePasienIcu();
  const [unit, setUnit] = useState("");
  const unitList = [...new Map((data ?? []).map((r) => [String(r.unit_id), r.unit_nama])).entries()];
  const rows = (data ?? []).filter((r) => !unit || String(r.unit_id) === unit);
  const ventilator = rows.filter((r) => r.dukungan_napas === "VENTILATOR" || r.dukungan_napas === "NIV").length;
  const vaso = rows.filter((r) => Number(r.vasoaktif_aktif) > 0).length;

  const columns: Column<PasienIcu>[] = [
    { key: "bed", header: "Bed", cell: (r) => <span className="font-semibold">{[r.kamar_nama, r.bed_kode].filter(Boolean).join(" / ") || r.unit_nama}</span> },
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-semibold">{r.pasien_nama}</p>
          <p className="text-xs text-muted">
            RM {r.no_rm} · {r.jenis_kelamin} · {umur(r.tanggal_lahir)} · DPJP {r.dpjp_nama ?? "-"}
          </p>
          {r.alergi && <Badge tone="danger" className="mt-1">Alergi: {r.alergi}</Badge>}
        </div>
      ),
    },
    { key: "news", header: "NEWS2", align: "center", cell: (r) => <Badge tone={newsTone(r.news2)}>{r.news2 ?? "-"}</Badge> },
    { key: "napas", header: "Dukungan napas", cell: (r) => (r.dukungan_napas ? LABEL_DUKUNGAN[r.dukungan_napas] ?? r.dukungan_napas : <span className="text-subtle">-</span>) },
    { key: "infus", header: "Infus aktif", align: "center", cell: (r) => (Number(r.infus_aktif) ? <span>{r.infus_aktif}{Number(r.vasoaktif_aktif) ? <Badge tone="danger" className="ml-1">vasoaktif</Badge> : null}</span> : "-") },
    { key: "skor", header: "SOFA / APACHE II", align: "center", cell: (r) => `${r.sofa ?? "-"} / ${r.apache2 ?? "-"}` },
    { key: "balans", header: "Balans hari ini", align: "right", cell: (r) => <span className={cn("tabular font-semibold", r.balans_hari_ini > 0 ? "text-info" : r.balans_hari_ini < 0 ? "text-warning" : "")}>{r.balans_hari_ini > 0 ? "+" : ""}{fmt(r.balans_hari_ini, 1)} mL</span> },
    { key: "obs", header: "Observasi terakhir", cell: (r) => (r.observasi_terakhir ? relatif(r.observasi_terakhir) : <span className="text-warning">Belum ada</span>) },
  ];

  return (
    <>
      <PageHeader
        title="ICU / HCU"
        description="Lembar observasi intensif per jam, ventilator, titrasi infus, balans cairan, dan skor SOFA / APACHE II."
        actions={
          <div className="flex gap-2">
            <ExportMenu
              modul="icu-pasien"
              sheets={() => [
                {
                  name: "Pasien ICU",
                  title: "Daftar Pasien ICU / HCU",
                  columns: [
                    { key: "unit_nama", header: "Unit" }, { key: "bed_kode", header: "Bed" }, { key: "no_rm", header: "No. RM" }, { key: "pasien_nama", header: "Nama" },
                    { key: "dpjp_nama", header: "DPJP" }, { key: "news2", header: "NEWS2" }, { key: "dukungan_napas", header: "Dukungan napas" }, { key: "sofa", header: "SOFA" },
                    { key: "apache2", header: "APACHE II" }, { key: "balans_hari_ini", header: "Balans hari ini (mL)" },
                  ],
                  rows,
                },
              ]}
            />
            <Button variant="outline" size="sm" icon={<RefreshCw />} loading={isFetching} onClick={() => refetch()}>
              Muat ulang
            </Button>
          </div>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Pasien intensif" value={rows.length} icon={<Activity />} />
        <StatCard label="Ventilator / NIV" value={ventilator} icon={<Wind />} tone="info" />
        <StatCard label="Dengan vasoaktif" value={vaso} icon={<HeartPulse />} tone="danger" />
        <StatCard label="NEWS2 ≥ 7" value={rows.filter((r) => (r.news2 ?? 0) >= 7).length} tone="warning" />
      </div>
      <Card padded={false}>
        {unitList.length > 1 && (
          <div className="flex items-center gap-3 border-b border-border p-3">
            <Select value={unit} onChange={(e) => setUnit(e.target.value)} className="w-56" options={[{ value: "", label: "Semua unit intensif" }, ...unitList.map(([value, label]) => ({ value, label }))]} />
          </div>
        )}
        <DataTable
          columns={columns}
          rows={data ? rows : undefined}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          onRowClick={(r) => router.push(`/icu/${r.id}`)}
          onRowIntent={(r) => router.prefetch(`/icu/${r.id}`)}
          empty="Tidak ada pasien di unit intensif. Pasien tampil bila dirawat di unit berjenis ICU/HCU atau memiliki observasi intensif 24 jam terakhir."
        />
      </Card>
    </>
  );
}
