"use client";

/**
 * VALIDASI DATA PERANGKAT (IHE PCD-01) — tab:
 *   Antrian      : data monitor/ventilator/pompa per pasien per slot → perawat setujui/koreksi/tolak
 *   Perangkat    : master perangkat (identitas EUI-64/serial, bed tetap)        [perangkat.kelola]
 *   Pemetaan MDC : kode ISO/IEEE 11073-10101 → parameter flowsheet ICU         [perangkat.kelola]
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Activity, Cable, ListChecks, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { api, errorMessage, type ApiMeta } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_JENIS_PERANGKAT, STATUS_ANTRIAN, useLokasi, useReferensi, type Antrian, type Perangkat, type PetaMdc } from "./api";
import { ValidasiDrawer } from "./validasi-drawer";

const RINGKAS = ["nadi", "spo2", "sistolik", "diastolik", "respirasi", "suhu", "map_invasif", "etco2", "peep"];

export function PerangkatPage() {
  const { can } = useAuth();
  const kelola = can("perangkat.kelola");
  const [tab, setTab] = useState("antrian");
  return (
    <>
      <PageHeader title="Validasi Data Perangkat" description="Data monitor pasien, ventilator & pompa infus (IHE PCD-01) — baru menjadi flowsheet ICU setelah divalidasi perawat." />
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "antrian", label: "Antrian validasi", icon: <ListChecks /> },
          { value: "master", label: "Perangkat", icon: <Cable />, hidden: !can("perangkat.lihat", "perangkat.kelola") },
          { value: "peta", label: "Pemetaan MDC", icon: <Activity />, hidden: !kelola },
        ]}
      >
        <TabPanel value="antrian">
          <AntrianTab />
        </TabPanel>
        <TabPanel value="master">
          <MasterTab kelola={kelola} />
        </TabPanel>
        <TabPanel value="peta">{kelola && <PetaTab />}</TabPanel>
      </Tabs>
    </>
  );
}

// =============================================================================
// ANTRIAN
// =============================================================================
function AntrianTab() {
  const [status, setStatus] = useState("MENUNGGU");
  const [page, setPage] = useState(1);
  const [buka, setBuka] = useState<number | null>(null);
  const ref = useReferensi();
  const label = Object.fromEntries((ref.data?.parameter ?? []).map((p) => [p.kode, p.label]));
  const q = useQuery({
    queryKey: ["perangkat", "antrian", { status, page }],
    queryFn: () => api.list<Antrian>("/perangkat/antrian", { status: status || undefined, page, limit: 25 }),
    refetchInterval: 30_000,
  });
  const meta = q.data?.meta as (ApiMeta & { ringkasan?: Record<string, number>; kedaluwarsa_jam?: number }) | undefined;
  const kolom: Column<Antrian>[] = [
    { key: "slot", header: "Waktu", cell: (r) => <span className="whitespace-nowrap">{tanggalJam(r.waktu_observasi)}</span> },
    {
      key: "pasien",
      header: "Pasien / bed",
      cell: (r) => (
        <div className="min-w-0">
          <p className="truncate font-semibold">{r.pasien_nama}</p>
          <p className="truncate text-xs text-muted">
            {r.no_rm ? `RM ${r.no_rm} · ` : ""}
            {r.unit_nama} · {r.kamar_nama ?? "-"} {r.bed_kode ?? ""}
          </p>
        </div>
      ),
    },
    {
      key: "nilai",
      header: "Nilai perangkat",
      cell: (r) => (
        <div className="flex flex-wrap gap-1">
          {RINGKAS.filter((k) => r.nilai[k]).map((k) => (
            <Badge key={k}>
              {label[k] ?? k} {r.nilai[k].nilai}
            </Badge>
          ))}
          {r.pompa.length > 0 && <Badge tone="info">{r.pompa.length} pompa</Badge>}
        </div>
      ),
      hideOnMobile: true,
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <div className="flex flex-wrap gap-1">
          <Badge tone={r.lewat_batas ? "neutral" : STATUS_ANTRIAN[r.status].tone}>{r.lewat_batas ? "Lewat batas" : STATUS_ANTRIAN[r.status].label}</Badge>
          {r.identitas_cocok === 0 && <Badge tone="danger">Identitas beda</Badge>}
          {r.peringatan.length > 0 && <Badge tone="warning">{r.peringatan.length} peringatan</Badge>}
        </div>
      ),
    },
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Menunggu (24 jam)" value={meta?.ringkasan?.MENUNGGU ?? 0} tone="warning" />
        <StatCard label="Disetujui" value={meta?.ringkasan?.DISETUJUI ?? 0} tone="success" />
        <StatCard label="Ditolak" value={meta?.ringkasan?.DITOLAK ?? 0} tone="danger" />
        <StatCard label="Kedaluwarsa" value={meta?.ringkasan?.KEDALUWARSA ?? 0} hint={meta?.kedaluwarsa_jam ? `Batas ${meta.kedaluwarsa_jam} jam` : undefined} />
      </div>
      <Card>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label="Status" className="w-56">
            <Select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              placeholder="Semua status"
              options={Object.entries(STATUS_ANTRIAN).map(([value, s]) => ({ value, label: s.label }))}
            />
          </Field>
          <Button variant="outline" size="sm" icon={<RefreshCw className={cn(q.isFetching && "animate-spin")} />} onClick={() => q.refetch()}>
            Muat ulang
          </Button>
        </div>
        <DataTable
          columns={kolom}
          rows={q.data?.data}
          rowKey={(r) => r.id}
          loading={q.isLoading}
          error={q.error ? errorMessage(q.error) : null}
          onRetry={q.refetch}
          onRowClick={(r) => setBuka(r.id)}
          empty={status === "MENUNGGU" ? "Tidak ada data perangkat yang menunggu validasi" : "Belum ada data"}
        />
        <Pagination meta={q.data?.meta} onPageChange={setPage} className="mt-3" />
      </Card>
      <ValidasiDrawer id={buka} onClose={() => setBuka(null)} />
    </div>
  );
}

// =============================================================================
// MASTER PERANGKAT
// =============================================================================
type FormPerangkat = { id?: number; kode: string; nama: string; jenis: Perangkat["jenis"]; merek: string; model: string; no_seri: string; unit_id: string; tempat_tidur_id: string; aktif: boolean; catatan: string };
const KOSONG: FormPerangkat = { kode: "", nama: "", jenis: "MONITOR", merek: "", model: "", no_seri: "", unit_id: "", tempat_tidur_id: "", aktif: true, catatan: "" };

function MasterTab({ kelola }: { kelola: boolean }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["perangkat", "master"], queryFn: () => api.get<Perangkat[]>("/perangkat/master") });
  const lokasi = useLokasi(kelola);
  const [f, setF] = useState<FormPerangkat | null>(null);
  const [galat, setGalat] = useState<Record<string, string>>({});
  const [sibuk, setSibuk] = useState(false);
  const unit = lokasi.data?.find((u) => String(u.id) === f?.unit_id);

  const simpan = async () => {
    if (!f) return;
    const e: Record<string, string> = {};
    if (f.kode.trim().length < 3) e.kode = "Kode minimal 3 karakter";
    if (!f.nama.trim()) e.nama = "Nama wajib diisi";
    if (!f.unit_id) e.unit_id = "Unit wajib dipilih";
    setGalat(e);
    if (Object.keys(e).length) return;
    const body = { kode: f.kode.trim(), nama: f.nama, jenis: f.jenis, merek: f.merek, model: f.model, no_seri: f.no_seri, unit_id: Number(f.unit_id), tempat_tidur_id: f.tempat_tidur_id ? Number(f.tempat_tidur_id) : null, aktif: f.aktif, catatan: f.catatan };
    setSibuk(true);
    try {
      if (f.id) await api.patch(`/perangkat/master/${f.id}`, body);
      else await api.post("/perangkat/master", body);
      toast.success("Perangkat disimpan");
      setF(null);
      await qc.invalidateQueries({ queryKey: ["perangkat", "master"] });
    } catch (err) {
      toastGagal(err, { setFields: setGalat });
    } finally {
      setSibuk(false);
    }
  };
  const hapus = async (p: Perangkat) => {
    if (!(await confirm({ title: `Hapus perangkat ${p.nama}?`, description: "Data dari perangkat ini tidak akan diterima lagi.", tone: "danger" }))) return;
    try {
      await api.delete(`/perangkat/master/${p.id}`);
      toast.success("Perangkat dihapus");
      await qc.invalidateQueries({ queryKey: ["perangkat", "master"] });
    } catch (err) {
      toastGagal(err);
    }
  };
  const kolom: Column<Perangkat>[] = [
    { key: "nama", header: "Perangkat", cell: (p) => (<div><p className="font-semibold">{p.nama}</p><p className="font-mono text-xs text-muted">{p.kode}</p></div>) },
    { key: "jenis", header: "Jenis", cell: (p) => LABEL_JENIS_PERANGKAT[p.jenis], hideOnMobile: true },
    { key: "lokasi", header: "Lokasi", cell: (p) => `${p.unit_nama}${p.bed_kode ? ` · ${p.kamar_nama} ${p.bed_kode}` : " · bergerak (PV1-3)"}` },
    { key: "data", header: "Data terakhir", cell: (p) => tanggalJam(p.terakhir_data_at), hideOnMobile: true },
    { key: "aktif", header: "Status", cell: (p) => <Badge tone={p.aktif ? "success" : "neutral"}>{p.aktif ? "Aktif" : "Nonaktif"}</Badge> },
    ...(kelola
      ? [
          {
            key: "aksi",
            header: "",
            align: "right" as const,
            cell: (p: Perangkat) => (
              <div className="flex justify-end gap-1">
                <Button size="sm" variant="ghost" icon={<Pencil />} aria-label="Ubah" onClick={() => { setGalat({}); setF({ id: p.id, kode: p.kode, nama: p.nama, jenis: p.jenis, merek: p.merek ?? "", model: p.model ?? "", no_seri: p.no_seri ?? "", unit_id: String(p.unit_id), tempat_tidur_id: p.tempat_tidur_id ? String(p.tempat_tidur_id) : "", aktif: Boolean(p.aktif), catatan: p.catatan ?? "" }); }} />
                <Button size="sm" variant="ghost" icon={<Trash2 />} aria-label="Hapus" onClick={() => hapus(p)} />
              </div>
            ),
          },
        ]
      : []),
  ];
  return (
    <Card>
      {kelola && (
        <div className="mb-3 flex justify-end">
          <Button size="sm" icon={<Plus />} onClick={() => { setGalat({}); setF(KOSONG); }}>
            Tambah perangkat
          </Button>
        </div>
      )}
      <DataTable columns={kolom} rows={q.data} rowKey={(p) => p.id} loading={q.isLoading} error={q.error ? errorMessage(q.error) : null} onRetry={q.refetch} empty="Belum ada perangkat terdaftar" />
      <Modal
        onSubmit={simpan}
        open={Boolean(f)}
        onOpenChange={(o) => !o && setF(null)}
        title={f?.id ? "Ubah perangkat" : "Tambah perangkat"}
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setF(null)}>Batal</Button>
            <Button type="submit" loading={sibuk}>Simpan</Button>
          </>
        }
      >
        {f && (
          <FormGrid cols={2}>
            <Field label="Kode / EUI-64" required error={galat.kode} hint="Sama dengan OBX-18 yang dikirim gateway perangkat">
              <Input value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value })} maxLength={64} className="font-mono" />
            </Field>
            <Field label="Nama" required error={galat.nama}>
              <Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} maxLength={120} />
            </Field>
            <Field label="Jenis" required>
              <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as Perangkat["jenis"] })} options={Object.entries(LABEL_JENIS_PERANGKAT).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Unit" required error={galat.unit_id}>
              <Select value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value, tempat_tidur_id: "" })} placeholder="— Pilih unit —" options={(lokasi.data ?? []).map((u) => ({ value: String(u.id), label: u.nama }))} />
            </Field>
            <Field label="Bed tetap" error={galat.tempat_tidur_id} hint="Kosong = perangkat bergerak (lokasi dari PV1-3 kamar^bed)">
              <Select
                value={f.tempat_tidur_id}
                onChange={(e) => setF({ ...f, tempat_tidur_id: e.target.value })}
                placeholder="— Perangkat bergerak —"
                options={(unit?.kamar ?? []).flatMap((k) => k.beds.map((b) => ({ value: String(b.id), label: `${k.nama} · ${b.kode}` })))}
              />
            </Field>
            <Field label="Merek">
              <Input value={f.merek} onChange={(e) => setF({ ...f, merek: e.target.value })} maxLength={60} />
            </Field>
            <Field label="Model">
              <Input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} maxLength={60} />
            </Field>
            <Field label="No. seri">
              <Input value={f.no_seri} onChange={(e) => setF({ ...f, no_seri: e.target.value })} maxLength={60} />
            </Field>
            <Field label="Catatan">
              <Input value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} maxLength={255} />
            </Field>
            <Field label="Status">
              <Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label={f.aktif ? "Aktif — data diterima" : "Nonaktif — data ditolak"} />
            </Field>
          </FormGrid>
        )}
      </Modal>
    </Card>
  );
}

// =============================================================================
// PEMETAAN MDC
// =============================================================================
type FormPeta = { id?: number; kode_mdc: number | ""; ref_id: string; parameter: string; prioritas: number | ""; keterangan: string; aktif: boolean };

function PetaTab() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const ref = useReferensi();
  const q = useQuery({ queryKey: ["perangkat", "peta"], queryFn: () => api.get<PetaMdc[]>("/perangkat/peta-mdc") });
  const label = Object.fromEntries((ref.data?.parameter ?? []).map((p) => [p.kode, p.label]));
  const [f, setF] = useState<FormPeta | null>(null);
  const [galat, setGalat] = useState<Record<string, string>>({});
  const [sibuk, setSibuk] = useState(false);
  const simpan = async () => {
    if (!f) return;
    const e: Record<string, string> = {};
    if (f.kode_mdc === "" && !f.ref_id.trim()) e.kode_mdc = "Isi kode MDC numerik dan/atau REF ID";
    if (f.kode_mdc !== "" && (!Number.isInteger(f.kode_mdc) || f.kode_mdc <= 0)) e.kode_mdc = "Kode MDC bilangan bulat positif";
    if (f.ref_id.trim() && !/^MDC_[A-Z0-9_]{2,76}$/i.test(f.ref_id.trim())) e.ref_id = "REF ID diawali MDC_";
    if (!f.parameter) e.parameter = "Parameter wajib dipilih";
    setGalat(e);
    if (Object.keys(e).length) return;
    const body = { kode_mdc: f.kode_mdc === "" ? null : f.kode_mdc, ref_id: f.ref_id.trim() || null, parameter: f.parameter, prioritas: f.prioritas === "" ? 10 : f.prioritas, keterangan: f.keterangan, aktif: f.aktif };
    setSibuk(true);
    try {
      if (f.id) await api.patch(`/perangkat/peta-mdc/${f.id}`, body);
      else await api.post("/perangkat/peta-mdc", body);
      toast.success("Pemetaan disimpan");
      setF(null);
      await qc.invalidateQueries({ queryKey: ["perangkat", "peta"] });
    } catch (err) {
      toastGagal(err, { setFields: setGalat });
    } finally {
      setSibuk(false);
    }
  };
  const hapus = async (p: PetaMdc) => {
    if (!(await confirm({ title: "Hapus pemetaan?", tone: "danger" }))) return;
    try {
      await api.delete(`/perangkat/peta-mdc/${p.id}`);
      await qc.invalidateQueries({ queryKey: ["perangkat", "peta"] });
    } catch (err) {
      toastGagal(err);
    }
  };
  const kolom: Column<PetaMdc>[] = [
    { key: "kode", header: "Kode MDC", cell: (p) => <span className="font-mono">{p.kode_mdc ?? "—"}</span> },
    { key: "ref", header: "REF ID", cell: (p) => <span className="font-mono text-xs">{p.ref_id ?? "—"}</span> },
    { key: "param", header: "Parameter flowsheet", cell: (p) => label[p.parameter] ?? p.parameter },
    { key: "prio", header: "Prioritas", cell: (p) => p.prioritas, hideOnMobile: true },
    { key: "aktif", header: "Status", cell: (p) => <Badge tone={p.aktif ? "success" : "neutral"}>{p.aktif ? "Aktif" : "Nonaktif"}</Badge> },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (p) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" icon={<Pencil />} aria-label="Ubah" onClick={() => { setGalat({}); setF({ id: p.id, kode_mdc: p.kode_mdc ?? "", ref_id: p.ref_id ?? "", parameter: p.parameter, prioritas: p.prioritas, keterangan: p.keterangan ?? "", aktif: Boolean(p.aktif) }); }} />
          <Button size="sm" variant="ghost" icon={<Trash2 />} aria-label="Hapus" onClick={() => hapus(p)} />
        </div>
      ),
    },
  ];
  return (
    <Card>
      <Alert tone="info" className="mb-3">
        Kode ISO/IEEE 11073-10101 (MDC). Lengkapi dari ekspor Rosetta Terminology Mapping (RTMMS) atau dokumen DEC vendor gateway. Pesan dicocokkan lewat kode numerik ATAU REF ID; bila dua kode memetakan parameter yang sama, prioritas lebih kecil diutamakan.
      </Alert>
      <div className="mb-3 flex justify-end">
        <Button size="sm" icon={<Plus />} onClick={() => { setGalat({}); setF({ kode_mdc: "", ref_id: "", parameter: "", prioritas: 10, keterangan: "", aktif: true }); }}>
          Tambah pemetaan
        </Button>
      </div>
      <DataTable columns={kolom} rows={q.data} rowKey={(p) => p.id} loading={q.isLoading} error={q.error ? errorMessage(q.error) : null} onRetry={q.refetch} />
      <Modal
        onSubmit={simpan}
        open={Boolean(f)}
        onOpenChange={(o) => !o && setF(null)}
        title={f?.id ? "Ubah pemetaan MDC" : "Tambah pemetaan MDC"}
        footer={
          <>
            <Button variant="ghost" onClick={() => setF(null)}>Batal</Button>
            <Button type="submit" loading={sibuk}>Simpan</Button>
          </>
        }
      >
        {f && (
          <FormGrid cols={2}>
            <Field label="Kode MDC numerik" error={galat.kode_mdc}>
              <AngkaInput bulat value={f.kode_mdc} onChange={(v) => setF({ ...f, kode_mdc: v })} invalid={Boolean(galat.kode_mdc)} />
            </Field>
            <Field label="REF ID" error={galat.ref_id}>
              <Input value={f.ref_id} onChange={(e) => setF({ ...f, ref_id: e.target.value.toUpperCase() })} maxLength={80} className="font-mono" placeholder="MDC_PULS_OXIM_SAT_O2" />
            </Field>
            <Field label="Parameter flowsheet" required error={galat.parameter}>
              <Select value={f.parameter} onChange={(e) => setF({ ...f, parameter: e.target.value })} placeholder="— Pilih —" options={(ref.data?.parameter ?? []).map((p) => ({ value: p.kode, label: p.label }))} />
            </Field>
            <Field label="Prioritas (1 = utama)" error={galat.prioritas}>
              <AngkaInput bulat value={f.prioritas} onChange={(v) => setF({ ...f, prioritas: v })} />
            </Field>
            <Field label="Keterangan">
              <Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} maxLength={150} />
            </Field>
            <Field label="Status">
              <Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label={f.aktif ? "Aktif" : "Nonaktif"} />
            </Field>
          </FormGrid>
        )}
      </Modal>
    </Card>
  );
}
