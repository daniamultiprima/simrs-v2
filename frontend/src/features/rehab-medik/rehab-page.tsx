"use client";

/**
 * UNIT REHABILITASI MEDIK (KFR) — tiga tab:
 *   Program : daftar program terapi (aktif/selesai/dihentikan) → detail di laci
 *   Jadwal  : papan sesi per tanggal untuk terapis
 *   Rekap   : jumlah sesi, pasien, rerata penurunan nyeri, per terapis (Excel)
 * Program baru dibuat dari ruang kerja RME kunjungan (tab "Rehab Medik").
 */
import { useState } from "react";
import { Accessibility, CalendarDays, ChartColumn, Download } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { angka, tanggal, tanggalHari, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { StatusBadge } from "@/components/ui/badge";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { STATUS_PROGRAM, STATUS_SESI, useProgram, useProgramList, useRekapKfr, useSesiHarian, type Program } from "./api";
import { ProgramDetail, ProgresBar } from "./program-detail";

function ProgramDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { data, isLoading, error, refetch } = useProgram(id);
  return (
    <Drawer open={Boolean(id)} onOpenChange={(o) => !o && onClose()} title={data ? `${data.pasien_nama} · RM ${data.no_rm}` : "Program rehabilitasi"} description={data ? `${data.penjamin_nama}${data.no_kartu ? ` · ${data.no_kartu}` : ""}` : undefined} width="max-w-4xl">
      <div className="p-6">{isLoading ? <Spinner /> : error || !data ? <ErrorState message={errorMessage(error)} onRetry={refetch} /> : <ProgramDetail program={data} />}</div>
    </Drawer>
  );
}

function ProgramTab() {
  const [f, setF] = useUrlState({ status: "AKTIF", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useProgramList({ status: f.status, q: f.q, page: Number(f.page) || 1 });
  const [id, setId] = useState<number | null>(null);
  const cols: Column<Program>[] = [
    { key: "no", header: "No. program", cell: (r) => <span className="font-semibold">{r.no_program}</span> },
    { key: "pasien", header: "Pasien", cell: (r) => (<span><span className="block font-semibold">{r.pasien_nama}</span><span className="text-xs text-muted">RM {r.no_rm} · {r.penjamin_nama}</span></span>) },
    { key: "dx", header: "Diagnosis fungsi", cell: (r) => <span className="line-clamp-2 text-sm">{r.diagnosis_fungsi}</span>, hideOnMobile: true },
    { key: "progres", header: "Progres", cell: (r) => <div className="w-36"><ProgresBar p={r} /></div> },
    { key: "jadwal", header: "Jadwal berikutnya", cell: (r) => (r.jadwal_berikutnya ? tanggalHari(r.jadwal_berikutnya) : "-"), hideOnMobile: true },
    { key: "status", header: "Status", cell: (r) => (<span className="flex flex-col items-start gap-1"><StatusBadge status={r.status} map={STATUS_PROGRAM} />{r.status === "AKTIF" && r.progres.evaluasi_jatuh_tempo && <span className="text-xs font-semibold text-warning">Perlu evaluasi</span>}</span>) },
  ];
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status" className="w-44">
            <Select value={f.status} placeholder="Semua" onChange={(e) => setF({ status: e.target.value, page: "1" })} options={Object.entries(STATUS_PROGRAM).map(([value, v]) => ({ value, label: v.label }))} />
          </Field>
          <SearchInput value={f.q} onChange={(q) => setF({ q, page: "1" })} placeholder="Cari nama / No. RM / No. program" className="w-full sm:w-72" />
        </div>
      </Card>
      <Card padded={false}>
        <DataTable columns={cols} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(r) => setId(r.id)} empty={<EmptyState icon={<Accessibility />} title="Belum ada program" description="Program dibuat dokter SpKFR dari tab Rehab Medik di ruang kerja RME." />} />
        <Pagination meta={data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      </Card>
      <ProgramDrawer id={id} onClose={() => setId(null)} />
    </div>
  );
}

function JadwalTab() {
  const [f, setF] = useUrlState({ tanggal: toInputDate() });
  const { data = [], isLoading, error, refetch } = useSesiHarian(f.tanggal);
  const [id, setId] = useState<number | null>(null);
  return (
    <div className="space-y-4">
      <Card>
        <Field label="Tanggal" className="w-44">
          <Input type="date" value={f.tanggal} onChange={(e) => setF({ tanggal: e.target.value })} />
        </Field>
      </Card>
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : !data.length ? (
        <Card>
          <EmptyState icon={<CalendarDays />} title={`Tidak ada sesi pada ${tanggal(f.tanggal)}`} />
        </Card>
      ) : (
        <Card padded={false}>
          <ul className="divide-y divide-border">
            {data.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => setId(s.program_id)} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface-2">
                  <span className="w-14 shrink-0 text-sm font-bold tabular">{s.jam ? s.jam.slice(0, 5) : "—"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{s.pasien_nama}</span>
                    <span className="block text-xs text-muted">
                      RM {s.no_rm} · {s.no_program}
                      {s.sesi_ke ? ` · sesi ke-${s.sesi_ke}` : ""}
                      {s.terapis_nama ? ` · ${s.terapis_nama}` : ""}
                    </span>
                  </span>
                  <StatusBadge status={s.status} map={STATUS_SESI} />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <ProgramDrawer id={id} onClose={() => setId(null)} />
    </div>
  );
}

function RekapTab() {
  const awal = new Date();
  awal.setDate(1);
  const [f, setF] = useState({ dari: toInputDate(awal), sampai: toInputDate() });
  const { data, isLoading, error, refetch } = useRekapKfr(f);
  const unduh = () => {
    if (!data) return;
    void exportExcel({
      filename: `rekap-kfr-${f.dari}-${f.sampai}`,
      sheets: [
        {
          name: "Ringkasan",
          title: "REKAP REHABILITASI MEDIK (KFR)",
          subtitle: `Periode ${tanggal(f.dari)} s.d. ${tanggal(f.sampai)}`,
          tanpaTotal: true,
          // Nilai disimpan sebagai angka (kosong bila belum ada data, bukan teks "-").
          columns: [{ header: "Indikator", key: "k", width: 36 }, { header: "Nilai", key: "v", width: 16, format: "number" }],
          rows: [
            { k: "Sesi selesai", v: data.sesi_selesai },
            { k: "Pasien dilayani", v: data.pasien },
            { k: "Program baru", v: data.program_baru },
            { k: "Evaluasi ulang", v: data.evaluasi },
            { k: "Tidak hadir", v: data.tidak_hadir },
            { k: "Rerata durasi (menit)", v: data.rata_durasi ?? null },
            { k: "Rerata penurunan nyeri", v: data.rata_penurunan_nyeri ?? null },
          ],
        },
        { name: "Per terapis", columns: [{ header: "Terapis", key: "terapis_nama", width: 36 }, { header: "Sesi", key: "sesi", width: 10, format: "number" }], rows: data.per_terapis.map((t) => ({ ...t, terapis_nama: t.terapis_nama ?? "(tidak dicatat)" })) },
      ],
    });
  };
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari" className="w-44">
            <Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-44">
            <Input type="date" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} />
          </Field>
          <Button variant="outline" icon={<Download />} onClick={unduh} disabled={!data} className="ml-auto">
            Excel
          </Button>
        </div>
      </Card>
      {isLoading ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Sesi selesai" value={angka(data.sesi_selesai)} icon={<Accessibility />} />
            <StatCard label="Pasien" value={angka(data.pasien)} tone="info" />
            <StatCard label="Rerata penurunan nyeri" value={data.rata_penurunan_nyeri ?? "-"} hint="skala 0–10 (sebelum − sesudah)" tone="success" />
            <StatCard label="Tidak hadir" value={angka(data.tidak_hadir)} tone="warning" />
          </div>
          <Card>
            <CardHeader title="Sesi per terapis" icon={<ChartColumn />} />
            {!data.per_terapis.length ? (
              <p className="text-sm text-muted">Belum ada sesi.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {data.per_terapis.map((t, i) => (
                  <li key={i} className="flex justify-between py-2">
                    <span>{t.terapis_nama ?? "(tidak dicatat)"}</span>
                    <b>{angka(t.sesi)}</b>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

export function RehabMedikPage() {
  const [s, setS] = useUrlState({ tab: "program" });
  return (
    <div className="space-y-5">
      <PageHeader title="Rehabilitasi Medik" description="Program terapi KFR: fisioterapi, okupasi terapi, terapi wicara, ortotik-prostetik." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "program", label: "Program", icon: <Accessibility /> },
          { value: "jadwal", label: "Jadwal sesi", icon: <CalendarDays /> },
          { value: "rekap", label: "Rekap", icon: <ChartColumn /> },
        ]}
      >
        <TabPanel value="program">
          <ProgramTab />
        </TabPanel>
        <TabPanel value="jadwal">
          <JadwalTab />
        </TabPanel>
        <TabPanel value="rekap">
          <RekapTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}
