"use client";

/**
 * eMAR — WORKLIST PERAWAT per ruangan. Pasien diurutkan: dosis terlambat →
 * jatuh tempo → bed. Klik baris → panel MAR pasien (drawer) untuk memberi obat.
 * Ruangan & tanggal disimpan di URL; data diperbarui seketika lewat socket.
 */
import { Suspense, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BedDouble, Syringe } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { jam, toInputDate, umur } from "@/lib/format";
import { useSocketEvent } from "@/hooks/use-socket";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { DataTable } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { HelpButton } from "@/components/shared/help-button";
import { useEmarRuangan, type EmarRuanganRow } from "./api";
import { EmarPanel } from "./emar-panel";

export function EmarPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const qc = useQueryClient();
  const [s, setS] = useUrlState({ unit: "", tanggal: toInputDate() });
  const [pasien, setPasien] = useState<EmarRuanganRow | null>(null);
  const units = useQuery({ queryKey: ["unit", "emar"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options", { jenis: ["RAWAT_INAP", "ICU", "IGD"] }), staleTime: 10 * 60_000 });
  const list = useEmarRuangan(s.unit, s.tanggal);
  useSocketEvent(s.unit ? `unit:${s.unit}` : null, "emar:update", () => qc.invalidateQueries({ queryKey: ["emar", "ruangan"] }));

  const rows = list.data ?? [];
  const tot = rows.reduce((a, r) => ({ terlambat: a.terlambat + r.terlambat, tempo: a.tempo + r.jatuh_tempo, beri: a.beri + r.diberikan_hari_ini, sisa: a.sisa + r.sisa_hari_ini }), { terlambat: 0, tempo: 0, beri: 0, sisa: 0 });

  return (
    <div className="space-y-6">
      <PageHeader title="Pemberian obat (eMAR)" description="Daftar kerja pemberian obat per ruangan dengan verifikasi 6 benar." actions={<HelpButton topic="emar" />} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select value={s.unit} onChange={(e) => setS({ unit: e.target.value })} className="w-64" placeholder="Pilih ruangan…" options={units.data ?? []} aria-label="Ruangan" />
          <Input type="date" value={s.tanggal} onChange={(e) => setS({ tanggal: e.target.value || toInputDate() })} className="w-44" aria-label="Tanggal" />
        </div>
        {!s.unit ? (
          <EmptyState title="Pilih ruangan" description="Pilih ruangan rawat inap / ICU / IGD untuk melihat daftar pasien dan jadwal obatnya." icon={<BedDouble />} />
        ) : (
          <>
            <div className="grid gap-4 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Dosis terlambat" value={tot.terlambat} tone="danger" />
              <StatCard label="Jatuh tempo (±60 mnt)" value={tot.tempo} tone="warning" />
              <StatCard label="Diberikan hari ini" value={tot.beri} tone="success" />
              <StatCard label="Sisa jadwal hari ini" value={tot.sisa} tone="info" />
            </div>
            <DataTable
              loading={list.isLoading}
              error={list.error ? errorMessage(list.error) : null}
              onRetry={list.refetch}
              rows={rows}
              rowKey={(r) => r.kunjungan_id}
              onRowClick={setPasien}
              rowClassName={(r) => (r.terlambat ? "bg-danger-soft/40" : undefined)}
              empty={<EmptyState title="Tidak ada pasien aktif di ruangan ini" icon={<Syringe />} />}
              columns={[
                { key: "bed", header: "Bed", cell: (r) => <span className="font-semibold">{r.bed_nama ?? (r.jenis === "IGD" ? "IGD" : "-")}</span> },
                {
                  key: "pasien",
                  header: "Pasien",
                  cell: (r) => (
                    <div>
                      <p className="font-semibold">{r.pasien_nama}</p>
                      <p className="text-xs text-muted">RM {r.no_rm} · {r.jenis_kelamin} · {umur(r.tanggal_lahir)}</p>
                      {r.alergi && <Badge tone="danger">Alergi: {r.alergi}</Badge>}
                    </div>
                  ),
                },
                {
                  key: "status",
                  header: "Status dosis",
                  cell: (r) => (
                    <div className="flex flex-wrap gap-1.5">
                      {r.terlambat > 0 && <Badge tone="danger" dot>{r.terlambat} terlambat</Badge>}
                      {r.jatuh_tempo > 0 && <Badge tone="warning" dot>{r.jatuh_tempo} jatuh tempo</Badge>}
                      {!r.terlambat && !r.jatuh_tempo && <Badge tone="success">Tepat waktu</Badge>}
                    </div>
                  ),
                },
                { key: "next", header: "Berikutnya", align: "center", cell: (r) => <span className="tabular font-semibold">{r.berikutnya ? jam(r.berikutnya) : "-"}</span> },
                { key: "hari", header: "Hari ini", align: "right", hideOnMobile: true, cell: (r) => <span className="tabular text-sm">{r.diberikan_hari_ini} diberikan · {r.sisa_hari_ini} sisa</span> },
              ]}
            />
          </>
        )}
      </Card>

      <Drawer open={!!pasien} onOpenChange={(o) => !o && setPasien(null)} title={pasien ? `${pasien.pasien_nama} · ${pasien.bed_nama ?? ""}` : ""} description={pasien ? `RM ${pasien.no_rm} · ${pasien.no_registrasi}` : undefined} width="max-w-5xl">
        {pasien && <EmarPanel key={pasien.kunjungan_id} kunjunganId={pasien.kunjungan_id} tanggalLahir={pasien.tanggal_lahir} />}
      </Drawer>
    </div>
  );
}
