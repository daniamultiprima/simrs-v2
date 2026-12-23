"use client";

/**
 * KEBUTUHAN TENAGA PERAWAT (DOUGLAS) vs JADWAL DINAS SDM — per ruang rawat, per tanggal & shift.
 * Tren selisih (kurang/lebih), rincian kategori pasien, dan ekspor Excel.
 */
import { Suspense } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Download, Users } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { tanggal as fmtTanggal, toInputDate } from "@/lib/format";
import { toastGagal } from "@/lib/umpan-balik";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { DataTable } from "@/components/ui/data-table";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { exportExcel } from "@/lib/export-excel";
import { LABEL_PERIODE, STATUS_KEBUTUHAN, useUnitRawat, type BarisKebutuhan, type RekapKebutuhan } from "./api";

const tujuhHariLalu = () => {
  const d = new Date();
  d.setDate(d.getDate() - 6);
  return toInputDate(d);
};

export function KebutuhanPerawatPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}

function Grafik({ baris }: { baris: BarisKebutuhan[] }) {
  const maks = Math.max(1, ...baris.map((b) => Math.max(b.kebutuhan, b.terjadwal)));
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <div className="flex h-40 min-w-max items-end gap-1 px-1" role="img" aria-label="Grafik kebutuhan vs perawat terjadwal per shift">
        {baris.map((b) => (
          <div key={`${b.tanggal}-${b.shift_id}`} className="flex w-6 flex-col items-center gap-1" title={`${fmtTanggal(b.tanggal)} ${b.shift_nama}: kebutuhan ${b.kebutuhan}, terjadwal ${b.terjadwal}`}>
            <div className="flex h-32 items-end gap-px">
              <div className="w-2.5 rounded-t bg-accent-500" style={{ height: `${(b.kebutuhan / maks) * 100}%` }} />
              <div className={`w-2.5 rounded-t ${b.status === "KURANG" ? "bg-danger" : "bg-info"}`} style={{ height: `${(b.terjadwal / maks) * 100}%` }} />
            </div>
            <span className="text-[10px] text-muted">{b.periode[0]}</span>
          </div>
        ))}
      </div>
      <p className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
        <span className="flex items-center gap-1">
          <span className="inline-block size-3 rounded bg-accent-500" /> Kebutuhan (Douglas)
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block size-3 rounded bg-info" /> Perawat terjadwal
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block size-3 rounded bg-danger" /> Terjadwal kurang dari kebutuhan
        </span>
        <span>P/S/M = pagi/siang/malam</span>
      </p>
    </div>
  );
}

function Inner() {
  const units = useUnitRawat(false);
  const [s, setS] = useUrlState({ unit: "", dari: tujuhHariLalu(), sampai: toInputDate() });
  const q = useQuery({
    queryKey: ["serah-terima", "rekap", s.unit, s.dari, s.sampai],
    queryFn: () => api.get<RekapKebutuhan>("/serah-terima/ketergantungan/rekap", { unit_id: s.unit, dari: s.dari, sampai: s.sampai }),
    enabled: Boolean(s.unit && s.dari && s.sampai && s.dari <= s.sampai),
  });
  const ekspor = async () => {
    if (!q.data) return;
    try {
      await exportExcel({
        filename: `kebutuhan-perawat-${q.data.unit.nama}-${s.dari}-${s.sampai}`,
        sheets: [
          {
            name: "Kebutuhan perawat",
            title: `Kebutuhan tenaga perawat (Douglas) vs jadwal dinas — ${q.data.unit.nama}`,
            subtitle: `${fmtTanggal(s.dari)} s.d. ${fmtTanggal(s.sampai)}`,
            tanpaTotal: true,
            columns: [
              { header: "Tanggal", key: "tanggal", format: "date" },
              { header: "Shift", key: "shift" },
              { header: "Pasien", key: "jumlah_pasien", format: "number" },
              { header: "Minimal", key: "MINIMAL", format: "number" },
              { header: "Parsial", key: "PARSIAL", format: "number" },
              { header: "Total", key: "TOTAL", format: "number" },
              { header: "Belum dinilai", key: "belum_dinilai", format: "number" },
              { header: "Σ koefisien", key: "jam_perawat", format: "number" },
              { header: "Kebutuhan", key: "kebutuhan", format: "number" },
              { header: "Terjadwal", key: "terjadwal", format: "number" },
              { header: "Selisih", key: "selisih", format: "number" },
              { header: "Status", key: "status_label" },
            ],
            rows: q.data.baris.map((b) => ({ ...b, shift: `${b.shift_nama} (${LABEL_PERIODE[b.periode]})`, status_label: STATUS_KEBUTUHAN[b.status].label })),
          },
        ],
      });
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Kebutuhan tenaga perawat"
        description="Kebutuhan perawat per shift menurut klasifikasi ketergantungan pasien (Douglas) dibanding perawat terjadwal pada jadwal dinas SDM."
        actions={
          <Link href="/serah-terima">
            <Button variant="ghost" icon={<ArrowLeft />}>
              Serah terima dinas
            </Button>
          </Link>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select value={s.unit} onChange={(e) => setS({ unit: e.target.value })} className="w-full sm:w-64" placeholder="Pilih ruang rawat…" options={units.data ?? []} aria-label="Ruangan" />
          <Input type="date" value={s.dari} onChange={(e) => setS({ dari: e.target.value })} className="w-full sm:w-44" aria-label="Dari tanggal" />
          <Input type="date" value={s.sampai} onChange={(e) => setS({ sampai: e.target.value })} className="w-full sm:w-44" aria-label="Sampai tanggal" />
          <Button variant="outline" icon={<Download />} className="sm:ml-auto" disabled={!q.data?.baris.length} onClick={ekspor}>
            Ekspor Excel
          </Button>
        </div>
        {!s.unit ? (
          <EmptyState title="Pilih ruang rawat" description="Rekap ditampilkan per ruang rawat inap / intensif (maksimal 62 hari)." icon={<Users />} />
        ) : s.dari > s.sampai ? (
          <div className="p-4">
            <Alert tone="warning">Tanggal akhir harus setelah tanggal awal.</Alert>
          </div>
        ) : (
          <div className="space-y-4 p-4">
            {q.data && (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard label="Shift dianalisis" value={q.data.ringkasan.shift} tone="primary" />
                  <StatCard label="Shift kekurangan perawat" value={q.data.ringkasan.kurang} tone="danger" />
                  <StatCard label="Shift kelebihan perawat" value={q.data.ringkasan.lebih} tone="info" />
                  <StatCard label="Penilaian pasien belum ada" value={q.data.ringkasan.belum_dinilai} hint="pasien-shift tanpa klasifikasi" tone="warning" />
                </div>
                {q.data.baris.length > 0 && <Grafik baris={q.data.baris} />}
              </>
            )}
            <DataTable
              loading={q.isLoading}
              error={q.error ? errorMessage(q.error) : null}
              onRetry={q.refetch}
              rows={q.data?.baris}
              rowKey={(b) => `${b.tanggal}-${b.shift_id}`}
              rowClassName={(b) => (b.status === "KURANG" ? "bg-danger-soft/40" : undefined)}
              empty={<EmptyState title="Tidak ada shift dinas pada rentang ini" />}
              columns={[
                { key: "tanggal", header: "Tanggal", cell: (b) => fmtTanggal(b.tanggal) },
                { key: "shift", header: "Shift", cell: (b) => `${b.shift_nama} (${LABEL_PERIODE[b.periode]})` },
                { key: "pasien", header: "Pasien (M/P/T)", cell: (b) => `${b.jumlah_pasien} (${b.MINIMAL}/${b.PARSIAL}/${b.TOTAL})${b.belum_dinilai ? ` · ${b.belum_dinilai} belum` : ""}` },
                { key: "kebutuhan", header: "Kebutuhan", align: "right", cell: (b) => <span title={`Σ koefisien ${b.jam_perawat}`}>{b.kebutuhan}</span> },
                { key: "terjadwal", header: "Terjadwal", align: "right", cell: (b) => b.terjadwal },
                { key: "selisih", header: "Selisih", align: "right", cell: (b) => `${b.selisih > 0 ? "+" : ""}${b.selisih}` },
                { key: "status", header: "Status", cell: (b) => <Badge tone={STATUS_KEBUTUHAN[b.status].tone}>{STATUS_KEBUTUHAN[b.status].label}</Badge> },
              ]}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
