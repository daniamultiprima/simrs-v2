"use client";

/**
 * UTILITAS & INSPEKSI — jadwal pemeriksaan/pengujian berkala (genset uji beban, gas medis, air, listrik)
 * dan log pelaksanaan dengan parameter terukur; nilai di luar rentang otomatis ABNORMAL & wajib tindak
 * lanjut (Permenkes 66/2016 lampiran F — pengelolaan prasarana/utilitas).
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarClock, ClipboardPen, Gauge, Zap } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { CrudSederhana } from "./crud-sederhana";
import { KEGIATAN_UTILITAS, SISTEM_UTILITAS, STATUS_JADWAL, opsiDari, useAksi } from "./api";

const K = "mfk-utilitas";
type ParamDef = { kode: string; label: string; min?: number; max?: number };
type Jadwal = { id: number; sistem: string; kegiatan: string; nama: string; lokasi: string | null; interval_hari: number; terakhir: string | null; hasil_terakhir: string | null; berikut: string; sisa_hari: number; status: string };
type Log = { id: number; sistem: string; kegiatan: string; waktu: string; lokasi: string | null; parameter: Record<string, number> | null; hasil: string; di_luar_rentang: { label: string; nilai: number }[] | null; durasi_menit: number | null; uraian: string | null; tindak_lanjut: string | null; petugas: string | null; jadwal_nama: string | null };
type LogForm = { jadwal_id: number | null; sistem: string; kegiatan: string; waktu: string; lokasi: string; parameter: Record<string, number | "">; hasil: string; durasi_menit: number | ""; uraian: string; tindak_lanjut: string };

function LogModal({ awal, onClose }: { awal: LogForm | null; onClose: () => void }) {
  const aksi = useAksi(K);
  const def = useQuery({ queryKey: [K, "parameter"], queryFn: () => api.get<Record<string, ParamDef[]>>("/mfk/utilitas/parameter"), staleTime: Infinity });
  const [f, setF] = useState<LogForm | null>(awal);
  const [prev, setPrev] = useState(awal);
  if (prev !== awal) {
    setPrev(awal);
    setF(awal);
  }
  const params = f ? (def.data?.[f.sistem] ?? []) : [];
  const luar = params.filter((p) => {
    const v = f?.parameter[p.kode];
    return v !== "" && v != null && ((p.min != null && v < p.min) || (p.max != null && v > p.max));
  });
  const abnormal = luar.length > 0 || f?.hasil === "ABNORMAL" || f?.kegiatan === "GANGGUAN";
  const simpan = async () => {
    if (!f) return;
    if (abnormal && !f.tindak_lanjut.trim()) return toast.error("Hasil abnormal/gangguan wajib diisi tindak lanjut");
    if (f.kegiatan === "GANGGUAN" && !f.uraian.trim()) return toast.error("Uraikan gangguan yang terjadi");
    const parameter = Object.fromEntries(Object.entries(f.parameter).filter(([, v]) => v !== ""));
    try {
      await aksi.mutateAsync({ path: "/mfk/utilitas/log", body: { ...f, parameter, durasi_menit: f.durasi_menit === "" ? null : f.durasi_menit } });
      toast.success("Log tersimpan");
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal open={Boolean(f)} onOpenChange={(o) => !o && onClose()} size="lg" title="Catat inspeksi / uji utilitas" onSubmit={simpan} footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
      {f && (
        <div className="space-y-4">
          <FormGrid cols={2}>
            <Field label="Sistem" required><Select value={f.sistem} disabled={Boolean(f.jadwal_id)} onChange={(e) => setF({ ...f, sistem: e.target.value, parameter: {} })} options={opsiDari(SISTEM_UTILITAS)} /></Field>
            <Field label="Kegiatan" required><Select value={f.kegiatan} disabled={Boolean(f.jadwal_id)} onChange={(e) => setF({ ...f, kegiatan: e.target.value })} options={opsiDari(KEGIATAN_UTILITAS)} /></Field>
            <Field label="Waktu" required><Input type="datetime-local" value={f.waktu} max={toInputDateTime()} onChange={(e) => setF({ ...f, waktu: e.target.value })} /></Field>
            <Field label="Lokasi"><Input value={f.lokasi} maxLength={150} onChange={(e) => setF({ ...f, lokasi: e.target.value })} /></Field>
            {params.map((p) => (
              <Field key={p.kode} label={p.label} hint={p.min != null || p.max != null ? `normal ${p.min ?? "…"} – ${p.max ?? "…"}` : undefined} error={luar.some((x) => x.kode === p.kode) ? "Di luar rentang normal" : undefined}>
                <AngkaInput value={f.parameter[p.kode] ?? ""} onChange={(v) => setF({ ...f, parameter: { ...f.parameter, [p.kode]: v } })} invalid={luar.some((x) => x.kode === p.kode)} />
              </Field>
            ))}
            <Field label="Durasi (menit)"><AngkaInput bulat value={f.durasi_menit} onChange={(v) => setF({ ...f, durasi_menit: v })} /></Field>
            <Field label="Hasil"><Select value={abnormal ? "ABNORMAL" : f.hasil} disabled={luar.length > 0 || f.kegiatan === "GANGGUAN"} onChange={(e) => setF({ ...f, hasil: e.target.value })} options={[{ value: "NORMAL", label: "Normal" }, { value: "ABNORMAL", label: "Abnormal" }]} /></Field>
            <Field label="Uraian / temuan" className="sm:col-span-2"><Textarea rows={2} maxLength={500} value={f.uraian} onChange={(e) => setF({ ...f, uraian: e.target.value })} /></Field>
            <Field label="Tindak lanjut" required={abnormal} className="sm:col-span-2"><Textarea rows={2} maxLength={500} value={f.tindak_lanjut} onChange={(e) => setF({ ...f, tindak_lanjut: e.target.value })} /></Field>
          </FormGrid>
          {abnormal && <Alert tone="warning">Hasil tercatat ABNORMAL{luar.length ? ` (${luar.map((x) => x.label).join(", ")})` : ""} — isi tindak lanjut.</Alert>}
        </div>
      )}
    </Modal>
  );
}

const formKosong = (j?: Jadwal): LogForm => ({ jadwal_id: j?.id ?? null, sistem: j?.sistem ?? "GENSET", kegiatan: j?.kegiatan ?? "INSPEKSI", waktu: toInputDateTime(), lokasi: j?.lokasi ?? "", parameter: {}, hasil: "NORMAL", durasi_menit: "", uraian: "", tindak_lanjut: "" });

function JadwalTab({ catat }: { catat: boolean }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "jadwal-status"], queryFn: () => api.get<Jadwal[]>("/mfk/utilitas/jadwal-status") });
  const ring = useQuery({ queryKey: [K, "ringkasan"], queryFn: () => api.get<{ jadwal_terlambat: Jadwal[]; abnormal_7_hari: { sistem: string; n: number }[]; gangguan_30_hari: { sistem: string; n: number; menit: number }[]; uji_beban_genset_terakhir: { waktu: string; hasil: string } | null }>("/mfk/utilitas/ringkasan") });
  const [form, setForm] = useState<LogForm | null>(null);
  const r = ring.data;
  return (
    <div className="space-y-5">
      {r && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Jadwal terlambat" value={angka(r.jadwal_terlambat.length)} icon={<CalendarClock />} tone={r.jadwal_terlambat.length ? "danger" : "success"} />
          <StatCard label="Abnormal 7 hari" value={angka(r.abnormal_7_hari.reduce((a, x) => a + x.n, 0))} icon={<Gauge />} tone="warning" />
          <StatCard label="Gangguan 30 hari" value={angka(r.gangguan_30_hari.reduce((a, x) => a + x.n, 0))} hint={r.gangguan_30_hari.map((g) => `${SISTEM_UTILITAS[g.sistem]} ${g.menit} mnt`).join(", ") || undefined} icon={<Zap />} tone="info" />
          <StatCard label="Uji beban genset terakhir" value={r.uji_beban_genset_terakhir ? tanggal(r.uji_beban_genset_terakhir.waktu) : "-"} hint={r.uji_beban_genset_terakhir?.hasil} icon={<Zap />} tone="accent" />
        </div>
      )}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <p className="text-sm text-muted">Jadwal jatuh tempo dihitung dari pelaksanaan terakhir + interval.</p>
          {catat && <Button className="ml-auto" icon={<ClipboardPen />} onClick={() => setForm(formKosong())}>Catat tanpa jadwal / gangguan</Button>}
        </div>
        <DataTable
          columns={[
            { key: "n", header: "Kegiatan", cell: (j: Jadwal) => <div><p className="font-semibold">{j.nama}</p><p className="text-xs text-muted">{SISTEM_UTILITAS[j.sistem]} · tiap {j.interval_hari} hari</p></div> },
            { key: "t", header: "Terakhir", cell: (j) => (j.terakhir ? `${tanggal(j.terakhir)}${j.hasil_terakhir === "ABNORMAL" ? " (abnormal)" : ""}` : "belum"), hideOnMobile: true },
            { key: "b", header: "Jatuh tempo", cell: (j) => tanggal(j.berikut) },
            { key: "s", header: "Status", cell: (j) => <StatusBadge status={j.status} map={STATUS_JADWAL} /> },
            ...(catat ? [{ key: "x", header: "", align: "right" as const, cell: (j: Jadwal) => <Button size="sm" variant="outline" onClick={() => setForm(formKosong(j))}>Catat</Button> }] : []),
          ]}
          rows={data}
          rowKey={(j) => j.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          empty={<EmptyState icon={<CalendarClock />} title="Belum ada jadwal inspeksi aktif" />}
        />
      </Card>
      <LogModal awal={form} onClose={() => setForm(null)} />
    </div>
  );
}

function LogTab() {
  const [f, setF] = useUrlState({ sistem: "", hasil: "", page: "1" });
  const list = useQuery({ queryKey: [K, "log", f], queryFn: ({ signal }) => api.list<Log>("/mfk/utilitas/log", { sistem: f.sistem || undefined, hasil: f.hasil || undefined, page: Number(f.page) || 1 }, signal), placeholderData: keepPreviousData });
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
        <Field label="Sistem" className="w-52"><Select value={f.sistem} onChange={(e) => setF({ sistem: e.target.value, page: "1" })} placeholder="Semua" options={opsiDari(SISTEM_UTILITAS)} /></Field>
        <Field label="Hasil" className="w-40"><Select value={f.hasil} onChange={(e) => setF({ hasil: e.target.value, page: "1" })} placeholder="Semua" options={[{ value: "NORMAL", label: "Normal" }, { value: "ABNORMAL", label: "Abnormal" }]} /></Field>
      </div>
      <DataTable
        columns={[
          { key: "w", header: "Waktu", cell: (l: Log) => tanggalJam(l.waktu) },
          { key: "k", header: "Kegiatan", cell: (l) => <div><p className="font-semibold">{SISTEM_UTILITAS[l.sistem]} — {KEGIATAN_UTILITAS[l.kegiatan]}</p><p className="text-xs text-muted">{l.jadwal_nama ?? l.lokasi ?? ""}</p></div> },
          { key: "p", header: "Parameter", cell: (l) => Object.entries(l.parameter ?? {}).map(([k, v]) => `${k}: ${angka(v, 2)}`).join(" · ") || "-", hideOnMobile: true },
          { key: "h", header: "Hasil", cell: (l) => <Badge tone={l.hasil === "NORMAL" ? "success" : "danger"}>{l.hasil}</Badge> },
          { key: "t", header: "Tindak lanjut", cell: (l) => l.tindak_lanjut ?? "-", hideOnMobile: true },
        ]}
        rows={list.data?.data}
        rowKey={(l) => l.id}
        loading={list.isLoading}
        error={list.error ? errorMessage(list.error) : null}
        onRetry={() => list.refetch()}
        empty={<EmptyState icon={<Gauge />} title="Belum ada log" />}
      />
      <Pagination meta={list.data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
    </Card>
  );
}

export function UtilitasPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "jadwal" });
  return (
    <div className="space-y-6">
      <PageHeader title="Utilitas & Inspeksi" description="Listrik/PLN, genset (uji beban), UPS, air bersih, gas medis & sistem utilitas lain — jadwal pemeriksaan berkala dan log pelaksanaan terdokumentasi (Permenkes 66/2016)." />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "jadwal", label: "Jadwal & jatuh tempo" }, { value: "log", label: "Log pelaksanaan" }, { value: "master", label: "Atur jadwal", hidden: !can("utilitas.kelola") }]}>
        <TabPanel value="jadwal" className="pt-5"><JadwalTab catat={can("utilitas.catat", "utilitas.kelola")} /></TabPanel>
        <TabPanel value="log" className="pt-5"><LogTab /></TabPanel>
        <TabPanel value="master" className="pt-5">
          <CrudSederhana<{ id: number; sistem: string; kegiatan: string; nama: string; interval_hari: number; mulai: string; aktif: number }>
            endpoint="/mfk/utilitas/jadwal"
            queryKey={K}
            judul="Jadwal inspeksi utilitas"
            bolehUbah={can("utilitas.kelola")}
            bolehHapus={can("utilitas.kelola")}
            kolom={[
              { key: "n", header: "Kegiatan", cell: (r) => r.nama },
              { key: "s", header: "Sistem", cell: (r) => `${SISTEM_UTILITAS[r.sistem]} · ${KEGIATAN_UTILITAS[r.kegiatan]}` },
              { key: "i", header: "Interval", cell: (r) => `${r.interval_hari} hari` },
              { key: "a", header: "Aktif", cell: (r) => (r.aktif ? "Ya" : "Tidak") },
            ]}
            isian={[
              { key: "nama", label: "Nama kegiatan", type: "text", required: true, lebar: true, maxLength: 150 },
              { key: "sistem", label: "Sistem", type: "select", required: true, options: opsiDari(SISTEM_UTILITAS), bawaan: "GENSET" },
              { key: "kegiatan", label: "Kegiatan", type: "select", required: true, options: opsiDari(KEGIATAN_UTILITAS).filter((o) => o.value !== "GANGGUAN"), bawaan: "INSPEKSI" },
              { key: "interval_hari", label: "Interval (hari)", type: "number", required: true },
              { key: "mulai", label: "Jatuh tempo pertama", type: "date", required: true },
              { key: "lokasi", label: "Lokasi", type: "text" },
              { key: "aktif", label: "Aktif", type: "switch" },
            ]}
          />
        </TabPanel>
      </Tabs>
    </div>
  );
}
