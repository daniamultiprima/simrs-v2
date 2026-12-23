"use client";

/**
 * PENGELOLAAN LIMBAH B3 — tab:
 *   Ringkasan : stok per TPS + lama simpan (FIFO) vs batas, peringatan izin pihak ketiga, timbulan bulan ini
 *   Logbook   : catat timbulan harian per unit & jenis (kg) → masuk TPS
 *   Manifes   : pengangkutan ke pihak ketiga berizin (nomor Festronik), konfirmasi diterima, batal
 *   Pengelolaan sendiri : pengeluaran TPS yang diolah/dimanfaatkan/ditimbun sendiri
 *   Neraca & SPEED : neraca per semester + rincian penyerahan → Excel / cetak untuk input SPEED KLH/BPLH
 *   Master    : jenis limbah (kode PP 22/2021), TPS, pihak ketiga (izin & kontrak)
 * Dasar: PP 22/2021, Permen LHK 6/2021, SE Dirjen Keslan HK.02.02/D/2266/2026 (lapor SPEED, target 31-12-2026).
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ClipboardList, Download, Factory, Plus, Printer, RefreshCw, Scale, Settings2, Trash2, Truck, Warehouse } from "lucide-react";
import { api, errorMessage, type ApiMeta } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { useUnitOptions } from "@/features/cssd/shared";
import { CrudSederhana } from "@/features/mfk/crud-sederhana";
import { useAksi } from "@/features/mfk/api";
import { CARA_KELUAR, KARAKTERISTIK, PERAN_PIHAK, STATUS_MANIFEST, STATUS_SIMPAN, daftarSemester, type Keluar, type Manifest, type Neraca, type Ringkasan, type StokTps, type Timbulan } from "./api";

const K = "limbah-b3";
/** Tanggal input N hari lalu (fungsi modul — bukan dipanggil langsung di render). */
const hariLaluInput = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));
/** Berat kg: hingga 3 desimal tanpa nol di belakang (toLocaleString sudah membuangnya), mis. "12,5 kg", "0 kg". */
const kgTeks = (n: number | null | undefined) => `${angka(n ?? 0, 3)} kg`;
const useOpsi = (path: string, params?: Record<string, string>) =>
  useQuery({ queryKey: [K, "opsi", path, params], queryFn: () => api.get<{ value: number; label: string }[]>(path, params), staleTime: 60_000 });

// =============================================================================== RINGKASAN
function RingkasanTab() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "ringkasan"], queryFn: () => api.get<Ringkasan>("/limbah-b3/ringkasan") });
  if (isLoading) return <Skeleton className="h-60" />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />;
  const lewat = data.peringatan.simpan.filter((s) => s.status === "LEWAT").length;
  return (
    <div className="space-y-5">
      {data.hari_ini <= "2026-12-31" && (
        <Alert tone="info" title="Pelaporan SPEED KLH/BPLH">
          SE Dirjen Keslan HK.02.02/D/2266/2026: seluruh RS melaporkan pengelolaan limbah B3 lewat SPEED minimal 1× per 6 bulan — target 100% paling lambat 31 Desember 2026. Gunakan tab
          <b> Neraca & SPEED</b> untuk menyiapkan data.
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Timbulan bulan ini" value={kgTeks(data.total_bulan_ini_kg)} hint={data.master.timbulan_terakhir ? `catatan terakhir ${tanggal(data.master.timbulan_terakhir)}` : "belum ada catatan"} icon={<Scale />} />
        <StatCard label="Tersimpan di TPS" value={kgTeks(data.stok.reduce((a, s) => a + s.stok_kg, 0))} hint={`${data.stok.length} jenis × TPS`} icon={<Warehouse />} tone="info" />
        <StatCard label="Lewat batas simpan" value={angka(lewat)} hint={`${data.peringatan.simpan.length - lewat} segera diangkut`} icon={<AlertTriangle />} tone={lewat ? "danger" : "success"} />
        <StatCard label="Izin/kontrak bermasalah" value={angka(data.peringatan.izin.length)} hint={`${data.manifest_belum_diterima} manifes belum dikonfirmasi diterima`} icon={<Truck />} tone={data.peringatan.izin.length ? "warning" : "success"} />
      </div>
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title="Stok & lama simpan per TPS" description="Lama simpan dihitung FIFO dari timbulan tertua yang belum keluar. Batas: Permen LHK 6/2021 (infeksius 2 hari / 90 hari bila didinginkan ≤ 0 °C; kategori 1: 180 hari, 90 hari bila ≥ 50 kg/hari; kategori 2: 365 hari)." />
        <DataTable
          columns={[
            { key: "tps", header: "TPS", cell: (r: StokTps) => r.tps_nama },
            { key: "jenis", header: "Jenis limbah", cell: (r) => <div><p className="font-semibold">{r.kode_limbah}</p><p className="text-xs text-muted">{r.jenis_nama}</p></div> },
            { key: "stok", header: "Stok", align: "right", cell: (r) => kgTeks(r.stok_kg) },
            { key: "umur", header: "Lama simpan", cell: (r) => (r.umur_hari != null ? `${r.umur_hari} / ${r.batas_hari} hari` : "-"), hideOnMobile: true },
            { key: "wajib", header: "Wajib keluar", cell: (r) => (r.wajib_keluar ? tanggal(r.wajib_keluar) : "-"), hideOnMobile: true },
            { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_SIMPAN} /> },
          ]}
          rows={data.stok}
          rowKey={(r) => `${r.tps_id}-${r.jenis_id}`}
          empty={<EmptyState icon={<Warehouse />} title="TPS kosong" />}
        />
      </Card>
      {data.peringatan.izin.length > 0 && (
        <Card padded={false}>
          <CardHeader className="p-4 pb-0" title="Izin & kontrak pihak ketiga" description="Manifes ditolak bila izin pengangkut/pengolah kedaluwarsa pada tanggal angkut." />
          <DataTable
            columns={[
              { key: "n", header: "Pihak ketiga", cell: (r: Ringkasan["peringatan"]["izin"][number]) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.peran.split(",").map((x) => PERAN_PIHAK[x] ?? x).join(", ")}</p></div> },
              { key: "d", header: "Dokumen", cell: (r) => `${r.dokumen === "IZIN" ? "Izin" : "Kontrak"} ${r.nomor ?? ""}` },
              { key: "b", header: "Berlaku s.d.", cell: (r) => tanggal(r.berlaku_sampai) },
              { key: "s", header: "Status", cell: (r) => <Badge tone={r.status === "KEDALUWARSA" ? "danger" : "warning"}>{r.status === "KEDALUWARSA" ? `Kedaluwarsa ${-r.sisa_hari} hari` : `Berakhir ${r.sisa_hari} hari lagi`}</Badge> },
            ]}
            rows={data.peringatan.izin}
            rowKey={(r) => `${r.pihak_id}-${r.dokumen}`}
          />
        </Card>
      )}
    </div>
  );
}

// =============================================================================== LOGBOOK
type BarisTimbulan = { jenis_id: number | null; berat_kg: number | ""; jumlah_kemasan: number | "" };
function LogbookTab({ catat, kelola }: { catat: boolean; kelola: boolean }) {
  const units = useUnitOptions();
  const tpsOpsi = useOpsi("/limbah-b3/tps/options");
  const aksi = useAksi(K);
  const confirm = useConfirm();
  const [f, setF] = useUrlState({ dari: hariLaluInput(30), sampai: toInputDate(), tps_id: "", page: "1" });
  const list = useQuery({
    queryKey: [K, "timbulan", f],
    queryFn: async ({ signal }) => {
      const r = await api.list<unknown>("/limbah-b3/timbulan", { dari: f.dari, sampai: f.sampai, tps_id: f.tps_id || undefined, page: Number(f.page) || 1 }, signal);
      return { ...(r.data as unknown as { rows: Timbulan[]; total_kg: number }), meta: r.meta as ApiMeta };
    },
    placeholderData: keepPreviousData,
  });
  const kosong = (): BarisTimbulan => ({ jenis_id: null, berat_kg: "", jumlah_kemasan: "" });
  const [form, setForm] = useState<{ tanggal: string; unit_id: string; tps_id: string; petugas: string; baris: BarisTimbulan[] } | null>(null);
  const simpan = async () => {
    if (!form) return;
    if (!form.tps_id) return toast.error("Pilih TPS tujuan");
    const baris = form.baris.filter((b) => b.jenis_id || b.berat_kg !== "");
    if (!baris.length) return toast.error("Isi minimal satu jenis limbah");
    if (baris.some((b) => !b.jenis_id || !(Number(b.berat_kg) > 0))) return toast.error("Setiap baris wajib memilih jenis & berat > 0 kg");
    if (new Set(baris.map((b) => b.jenis_id)).size !== baris.length) return toast.error("Jenis limbah yang sama diisi lebih dari sekali — gabungkan beratnya");
    try {
      await aksi.mutateAsync({ path: "/limbah-b3/timbulan", body: { tanggal: form.tanggal, unit_id: form.unit_id ? Number(form.unit_id) : null, tps_id: Number(form.tps_id), petugas: form.petugas, baris: baris.map((b) => ({ jenis_id: b.jenis_id, berat_kg: b.berat_kg, jumlah_kemasan: b.jumlah_kemasan === "" ? null : b.jumlah_kemasan })) } });
      toast.success("Timbulan tercatat");
      setForm(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const batal = async (r: Timbulan) => {
    const ok = await confirm({ title: `Batalkan catatan ${r.kode_limbah} ${kgTeks(r.berat_kg)}?`, reason: true, reasonLabel: "Alasan pembatalan", reasonMinLength: 5, tone: "danger" });
    if (!ok || ok === true) return;
    try {
      await aksi.mutateAsync({ path: `/limbah-b3/timbulan/${r.id}/batal`, body: { alasan: ok.reason } });
      toast.success("Catatan dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-5">
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Dari" className="w-40">
            <Input type="date" value={f.dari} max={f.sampai} onChange={(e) => setF({ dari: e.target.value, page: "1" })} />
          </Field>
          <Field label="Sampai" className="w-40">
            <Input type="date" value={f.sampai} min={f.dari} onChange={(e) => setF({ sampai: e.target.value, page: "1" })} />
          </Field>
          <Field label="TPS" className="w-48">
            <Select value={f.tps_id} onChange={(e) => setF({ tps_id: e.target.value, page: "1" })} placeholder="Semua TPS" options={(tpsOpsi.data ?? []).map((o) => ({ value: String(o.value), label: o.label }))} />
          </Field>
          <span className="text-sm text-muted">Total periode: <b>{kgTeks(list.data?.total_kg)}</b></span>
          {catat && (
            <Button className="ml-auto" icon={<Plus />} onClick={() => setForm({ tanggal: toInputDate(), unit_id: "", tps_id: "", petugas: "", baris: [kosong()] })}>
              Catat timbulan
            </Button>
          )}
        </div>
        <DataTable
          columns={[
            { key: "t", header: "Tanggal", cell: (r: Timbulan) => tanggal(r.tanggal) },
            { key: "u", header: "Unit", cell: (r) => r.unit_nama ?? "-", hideOnMobile: true },
            { key: "j", header: "Jenis", cell: (r) => <div><p className="font-semibold">{r.kode_limbah}</p><p className="text-xs text-muted">{r.jenis_nama}</p></div> },
            { key: "b", header: "Berat", align: "right", cell: (r) => kgTeks(r.berat_kg) },
            { key: "s", header: "TPS", cell: (r) => r.tps_nama, hideOnMobile: true },
            { key: "p", header: "Petugas", cell: (r) => r.petugas ?? r.dicatat_oleh ?? "-", hideOnMobile: true },
            ...(kelola ? [{ key: "x", header: "", align: "right" as const, cell: (r: Timbulan) => <Button size="icon" variant="ghost" aria-label="Batalkan" onClick={() => batal(r)}><Trash2 /></Button> }] : []),
          ]}
          rows={list.data?.rows}
          rowKey={(r) => r.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          empty={<EmptyState icon={<ClipboardList />} title="Belum ada catatan timbulan pada periode ini" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      </Card>
      <Modal
        open={Boolean(form)}
        onOpenChange={(o) => !o && setForm(null)}
        size="lg"
        title="Logbook timbulan limbah B3"
        description="Timbang per jenis & unit penghasil lalu simpan di TPS (kg)."
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>Batal</Button>
            <Button loading={aksi.isPending} onClick={simpan}>Simpan</Button>
          </>
        }
      >
        {form && (
          <div className="space-y-4">
            <FormGrid cols={2}>
              <Field label="Tanggal" required>
                <Input type="date" value={form.tanggal} max={toInputDate()} onChange={(e) => setForm({ ...form, tanggal: e.target.value })} />
              </Field>
              <Field label="TPS tujuan" required>
                <Select value={form.tps_id} onChange={(e) => setForm({ ...form, tps_id: e.target.value })} placeholder="Pilih TPS" options={(tpsOpsi.data ?? []).map((o) => ({ value: String(o.value), label: o.label }))} />
              </Field>
              <Field label="Unit penghasil">
                <Select value={form.unit_id} onChange={(e) => setForm({ ...form, unit_id: e.target.value })} placeholder="—" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} />
              </Field>
              <Field label="Petugas penimbang">
                <Input value={form.petugas} maxLength={100} onChange={(e) => setForm({ ...form, petugas: e.target.value })} />
              </Field>
            </FormGrid>
            {form.baris.map((b, i) => (
              <div key={i} className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[1fr_9rem_8rem_auto]">
                <Combobox<number> endpoint="/limbah-b3/jenis/options" value={b.jenis_id} onChange={(v) => setForm({ ...form, baris: form.baris.map((x, j) => (j === i ? { ...x, jenis_id: v } : x)) })} placeholder="Jenis limbah" aria-label="Jenis limbah" />
                <AngkaInput value={b.berat_kg} onChange={(v) => setForm({ ...form, baris: form.baris.map((x, j) => (j === i ? { ...x, berat_kg: v } : x)) })} trailing="kg" aria-label="Berat (kg)" invalid={b.berat_kg !== "" && !(Number(b.berat_kg) > 0)} />
                <AngkaInput bulat value={b.jumlah_kemasan} onChange={(v) => setForm({ ...form, baris: form.baris.map((x, j) => (j === i ? { ...x, jumlah_kemasan: v } : x)) })} trailing="kemasan" aria-label="Jumlah kemasan" />
                <Button size="icon" variant="ghost" aria-label="Hapus baris" disabled={form.baris.length === 1} onClick={() => setForm({ ...form, baris: form.baris.filter((_, j) => j !== i) })}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button variant="outline" icon={<Plus />} onClick={() => setForm({ ...form, baris: [...form.baris, kosong()] })} disabled={form.baris.length >= 50}>
              Tambah jenis
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
}

// =============================================================================== MANIFES
type ItemForm = { tps_id: string; jenis_id: number | null; berat_kg: number | ""; jumlah_kemasan: number | "" };
function ManifestTab({ kelola }: { kelola: boolean }) {
  const aksi = useAksi(K);
  const confirm = useConfirm();
  const tpsOpsi = useOpsi("/limbah-b3/tps/options");
  const angkut = useOpsi("/limbah-b3/pihak-opsi", { peran: "PENGANGKUT" });
  const penerima = useQuery({
    queryKey: [K, "opsi", "penerima"],
    queryFn: async () => {
      const semua = await Promise.all(["PENGOLAH", "PENGUMPUL", "PEMANFAAT", "PENIMBUN"].map((p) => api.get<{ value: number; label: string }[]>("/limbah-b3/pihak-opsi", { peran: p })));
      return [...new Map(semua.flat().map((o) => [o.value, o])).values()];
    },
  });
  const [f, setF] = useUrlState({ status: "", page: "1" });
  const list = useQuery({
    queryKey: [K, "manifest", f],
    queryFn: ({ signal }) => api.list<Manifest>("/limbah-b3/manifest", { status: f.status || undefined, page: Number(f.page) || 1 }, signal),
    placeholderData: keepPreviousData,
  });
  const [detailId, setDetailId] = useState<number | null>(null);
  const detail = useQuery({ queryKey: [K, "manifest-detail", detailId], queryFn: () => api.get<Manifest>(`/limbah-b3/manifest/${detailId}`), enabled: Boolean(detailId) });
  const [terima, setTerima] = useState<{ tanggal: string; berat: number | "" }>({ tanggal: toInputDate(), berat: "" });
  const kosong = (): ItemForm => ({ tps_id: "", jenis_id: null, berat_kg: "", jumlah_kemasan: "" });
  const [form, setForm] = useState<{ no_manifest: string; tanggal_angkut: string; pengangkut_id: string; penerima_id: string; no_polisi: string; pengemudi: string; catatan: string; item: ItemForm[] } | null>(null);

  const simpan = async () => {
    if (!form) return;
    if (form.no_manifest.trim().length < 3) return toast.error("Isi nomor manifes Festronik");
    if (!form.pengangkut_id || !form.penerima_id) return toast.error("Pilih pengangkut & pengolah/penerima berizin");
    if (form.item.some((x) => !x.tps_id || !x.jenis_id || !(Number(x.berat_kg) > 0))) return toast.error("Setiap baris wajib TPS, jenis & berat > 0 kg");
    try {
      const m = (await aksi.mutateAsync({
        path: "/limbah-b3/manifest",
        body: { ...form, pengangkut_id: Number(form.pengangkut_id), penerima_id: Number(form.penerima_id), item: form.item.map((x) => ({ tps_id: Number(x.tps_id), jenis_id: x.jenis_id, berat_kg: x.berat_kg, jumlah_kemasan: x.jumlah_kemasan === "" ? null : x.jumlah_kemasan })) },
      })) as Manifest;
      toast.success(`Manifes ${m.no_manifest} tercatat`);
      setForm(null);
      setDetailId(m.id);
    } catch (e) {
      toastGagal(e);
    }
  };
  const konfirmasi = async () => {
    try {
      await aksi.mutateAsync({ path: `/limbah-b3/manifest/${detailId}/terima`, body: { tanggal_diterima: terima.tanggal, berat_diterima_kg: terima.berat === "" ? null : terima.berat } });
      toast.success("Manifes dikonfirmasi diterima pengolah");
    } catch (e) {
      toastGagal(e);
    }
  };
  const batalkan = async () => {
    const ok = await confirm({ title: "Batalkan manifes?", description: "Limbah tercatat kembali di TPS.", reason: true, reasonMinLength: 5, tone: "danger" });
    if (!ok || ok === true) return;
    try {
      await aksi.mutateAsync({ path: `/limbah-b3/manifest/${detailId}/batal`, body: { alasan: ok.reason } });
      toast.success("Manifes dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };
  const m = detail.data;
  return (
    <div className="space-y-5">
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Status" className="w-48">
            <Select value={f.status} onChange={(e) => setF({ status: e.target.value, page: "1" })} placeholder="Semua" options={Object.entries(STATUS_MANIFEST).map(([value, v]) => ({ value, label: v.label }))} />
          </Field>
          {kelola && (
            <Button className="ml-auto" icon={<Truck />} onClick={() => setForm({ no_manifest: "", tanggal_angkut: toInputDate(), pengangkut_id: "", penerima_id: "", no_polisi: "", pengemudi: "", catatan: "", item: [kosong()] })}>
              Manifes baru
            </Button>
          )}
        </div>
        <DataTable
          columns={[
            { key: "n", header: "No. manifes", cell: (r: Manifest) => <span className="font-mono text-[13px] font-semibold">{r.no_manifest}</span> },
            { key: "t", header: "Tanggal angkut", cell: (r) => tanggal(r.tanggal_angkut) },
            { key: "p", header: "Pengangkut → penerima", cell: (r) => `${r.pengangkut_nama} → ${r.penerima_nama}`, hideOnMobile: true },
            { key: "b", header: "Berat", align: "right", cell: (r) => kgTeks(r.berat_kg) },
            { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_MANIFEST} /> },
          ]}
          rows={list.data?.data}
          rowKey={(r) => r.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(r) => setDetailId(r.id)}
          empty={<EmptyState icon={<Truck />} title="Belum ada manifes" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      </Card>

      <Drawer open={detailId !== null} onOpenChange={(o) => !o && setDetailId(null)} title={m ? `Manifes ${m.no_manifest}` : "Manifes"} width="max-w-3xl">
        {!m ? (
          detail.error ? <ErrorState message={errorMessage(detail.error)} onRetry={() => detail.refetch()} /> : <Skeleton className="h-40" />
        ) : (
          <div className="space-y-5">
            <DescList
              items={[
                { label: "Status", value: <StatusBadge status={m.status} map={STATUS_MANIFEST} /> },
                { label: "Tanggal angkut", value: tanggal(m.tanggal_angkut) },
                { label: "Pengangkut", value: `${m.pengangkut_nama} (izin ${m.pengangkut_izin})` },
                { label: "Penerima", value: `${m.penerima_nama} (izin ${m.penerima_izin})` },
                { label: "Kendaraan / pengemudi", value: [m.no_polisi, m.pengemudi].filter(Boolean).join(" · ") || "-" },
                { label: "Total berat", value: kgTeks(m.berat_kg) },
                ...(m.tanggal_diterima ? [{ label: "Diterima", value: `${tanggal(m.tanggal_diterima)}${m.berat_diterima_kg != null ? ` · ${kgTeks(m.berat_diterima_kg)}` : ""}` }] : []),
                ...(m.alasan_batal ? [{ label: "Alasan batal", value: m.alasan_batal }] : []),
              ]}
            />
            <DataTable
              columns={[
                { key: "t", header: "TPS", cell: (r: NonNullable<Manifest["item"]>[number]) => r.tps_nama },
                { key: "j", header: "Jenis", cell: (r) => `${r.kode_limbah} — ${r.jenis_nama}` },
                { key: "b", header: "Berat", align: "right", cell: (r) => kgTeks(r.berat_kg) },
              ]}
              rows={m.item}
              rowKey={(r) => r.id}
            />
            {kelola && m.status === "DIANGKUT" && (
              <Card>
                <CardHeader title="Konfirmasi diterima pengolah" description="Sesuai konfirmasi penerima di Festronik." />
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="Tanggal diterima" className="w-44">
                    <Input type="date" value={terima.tanggal} min={m.tanggal_angkut} max={toInputDate()} onChange={(e) => setTerima({ ...terima, tanggal: e.target.value })} />
                  </Field>
                  <Field label="Berat diterima" className="w-40">
                    <AngkaInput value={terima.berat} onChange={(v) => setTerima({ ...terima, berat: v })} trailing="kg" />
                  </Field>
                  <Button loading={aksi.isPending} onClick={konfirmasi}>Konfirmasi</Button>
                  <Button variant="danger-ghost" className="ml-auto" onClick={batalkan}>Batalkan manifes</Button>
                </div>
              </Card>
            )}
          </div>
        )}
      </Drawer>

      <Modal
        open={Boolean(form)}
        onOpenChange={(o) => !o && setForm(null)}
        size="lg"
        title="Manifes pengangkutan limbah B3"
        description="Nomor manifes elektronik (Festronik) diterbitkan saat pengangkutan. Hanya pihak ketiga dengan izin berlaku yang dapat dipilih."
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>Batal</Button>
            <Button loading={aksi.isPending} onClick={simpan}>Simpan</Button>
          </>
        }
      >
        {form && (
          <div className="space-y-4">
            <FormGrid cols={2}>
              <Field label="No. manifes (Festronik)" required>
                <Input value={form.no_manifest} maxLength={60} onChange={(e) => setForm({ ...form, no_manifest: e.target.value })} />
              </Field>
              <Field label="Tanggal angkut" required>
                <Input type="date" value={form.tanggal_angkut} max={toInputDate()} onChange={(e) => setForm({ ...form, tanggal_angkut: e.target.value })} />
              </Field>
              <Field label="Pengangkut berizin" required>
                <Select value={form.pengangkut_id} onChange={(e) => setForm({ ...form, pengangkut_id: e.target.value })} placeholder="Pilih" options={(angkut.data ?? []).map((o) => ({ value: String(o.value), label: o.label }))} />
              </Field>
              <Field label="Pengolah / penerima berizin" required>
                <Select value={form.penerima_id} onChange={(e) => setForm({ ...form, penerima_id: e.target.value })} placeholder="Pilih" options={(penerima.data ?? []).map((o) => ({ value: String(o.value), label: o.label }))} />
              </Field>
              <Field label="No. polisi kendaraan">
                <Input value={form.no_polisi} maxLength={20} onChange={(e) => setForm({ ...form, no_polisi: e.target.value })} />
              </Field>
              <Field label="Pengemudi">
                <Input value={form.pengemudi} maxLength={100} onChange={(e) => setForm({ ...form, pengemudi: e.target.value })} />
              </Field>
            </FormGrid>
            {form.item.map((x, i) => (
              <div key={i} className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[10rem_1fr_9rem_auto]">
                <Select value={x.tps_id} onChange={(e) => setForm({ ...form, item: form.item.map((y, j) => (j === i ? { ...y, tps_id: e.target.value } : y)) })} placeholder="TPS" aria-label="TPS" options={(tpsOpsi.data ?? []).map((o) => ({ value: String(o.value), label: o.label }))} />
                <Combobox<number> endpoint="/limbah-b3/jenis/options" value={x.jenis_id} onChange={(v) => setForm({ ...form, item: form.item.map((y, j) => (j === i ? { ...y, jenis_id: v } : y)) })} placeholder="Jenis limbah" aria-label="Jenis limbah" />
                <AngkaInput value={x.berat_kg} onChange={(v) => setForm({ ...form, item: form.item.map((y, j) => (j === i ? { ...y, berat_kg: v } : y)) })} trailing="kg" aria-label="Berat" />
                <Button size="icon" variant="ghost" aria-label="Hapus baris" disabled={form.item.length === 1} onClick={() => setForm({ ...form, item: form.item.filter((_, j) => j !== i) })}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button variant="outline" icon={<Plus />} onClick={() => setForm({ ...form, item: [...form.item, kosong()] })} disabled={form.item.length >= 30}>
              Tambah jenis
            </Button>
            <Field label="Catatan">
              <Textarea value={form.catatan} rows={2} maxLength={500} onChange={(e) => setForm({ ...form, catatan: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ======================================================================= PENGELOLAAN SENDIRI
function KeluarTab({ kelola }: { kelola: boolean }) {
  const aksi = useAksi(K);
  const confirm = useConfirm();
  const tpsOpsi = useOpsi("/limbah-b3/tps/options");
  const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: [K, "keluar", page], queryFn: ({ signal }) => api.list<Keluar>("/limbah-b3/keluar", { page }, signal), placeholderData: keepPreviousData });
  const [form, setForm] = useState<{ tanggal: string; tps_id: string; jenis_id: number | null; berat_kg: number | ""; cara: string; catatan: string } | null>(null);
  const simpan = async () => {
    if (!form) return;
    if (!form.tps_id || !form.jenis_id || !(Number(form.berat_kg) > 0) || !form.catatan.trim()) return toast.error("Lengkapi TPS, jenis, berat > 0 & keterangan");
    try {
      await aksi.mutateAsync({ path: "/limbah-b3/keluar", body: { ...form, tps_id: Number(form.tps_id) } });
      toast.success("Pengelolaan tercatat");
      setForm(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const batal = async (r: Keluar) => {
    const ok = await confirm({ title: "Batalkan catatan pengelolaan?", reason: true, reasonMinLength: 5, tone: "danger" });
    if (!ok || ok === true) return;
    try {
      await aksi.mutateAsync({ path: `/limbah-b3/keluar/${r.id}/batal`, body: { alasan: ok.reason } });
      toast.success("Dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <p className="text-sm text-muted">Pengeluaran dari TPS: penyerahan ke pihak ketiga tercatat otomatis dari manifes; di sini untuk limbah yang diolah/dimanfaatkan/ditimbun sendiri dengan izin RS.</p>
        {kelola && (
          <Button className="ml-auto" icon={<Factory />} onClick={() => setForm({ tanggal: toInputDate(), tps_id: "", jenis_id: null, berat_kg: "", cara: "DIOLAH_SENDIRI", catatan: "" })}>
            Catat pengelolaan sendiri
          </Button>
        )}
      </div>
      <DataTable
        columns={[
          { key: "t", header: "Tanggal", cell: (r: Keluar) => tanggal(r.tanggal) },
          { key: "j", header: "Jenis", cell: (r) => `${r.kode_limbah} — ${r.jenis_nama}` },
          { key: "b", header: "Berat", align: "right", cell: (r) => kgTeks(r.berat_kg) },
          { key: "c", header: "Cara", cell: (r) => (r.no_manifest ? `Manifes ${r.no_manifest}` : CARA_KELUAR[r.cara]), hideOnMobile: true },
          ...(kelola ? [{ key: "x", header: "", align: "right" as const, cell: (r: Keluar) => (r.no_manifest ? null : <Button size="icon" variant="ghost" aria-label="Batalkan" onClick={() => batal(r)}><Trash2 /></Button>) }] : []),
        ]}
        rows={list.data?.data}
        rowKey={(r) => r.id}
        loading={list.isLoading}
        error={list.error ? errorMessage(list.error) : null}
        onRetry={() => list.refetch()}
        empty={<EmptyState title="Belum ada pengeluaran" />}
      />
      <Pagination meta={list.data?.meta} onPageChange={setPage} className="p-4" />
      <Modal open={Boolean(form)} onOpenChange={(o) => !o && setForm(null)} title="Pengelolaan limbah oleh RS" onSubmit={simpan} footer={<><Button variant="ghost" onClick={() => setForm(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {form && (
          <FormGrid cols={2}>
            <Field label="Tanggal" required><Input type="date" value={form.tanggal} max={toInputDate()} onChange={(e) => setForm({ ...form, tanggal: e.target.value })} /></Field>
            <Field label="TPS" required><Select value={form.tps_id} onChange={(e) => setForm({ ...form, tps_id: e.target.value })} placeholder="Pilih" options={(tpsOpsi.data ?? []).map((o) => ({ value: String(o.value), label: o.label }))} /></Field>
            <Field label="Jenis limbah" required><Combobox<number> endpoint="/limbah-b3/jenis/options" value={form.jenis_id} onChange={(v) => setForm({ ...form, jenis_id: v })} /></Field>
            <Field label="Berat" required><AngkaInput value={form.berat_kg} onChange={(v) => setForm({ ...form, berat_kg: v })} trailing="kg" /></Field>
            <Field label="Cara pengelolaan" required className="sm:col-span-2"><Select value={form.cara} onChange={(e) => setForm({ ...form, cara: e.target.value })} options={Object.entries(CARA_KELUAR).filter(([k]) => k !== "DISERAHKAN").map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="Keterangan (alat & izin pengolahan)" required className="sm:col-span-2"><Input value={form.catatan} maxLength={255} onChange={(e) => setForm({ ...form, catatan: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </Card>
  );
}

// =============================================================================== NERACA
function NeracaTab() {
  const semester = daftarSemester();
  const [periode, setPeriode] = useState(semester[0].value);
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: [K, "neraca", periode], queryFn: () => api.get<Neraca>("/limbah-b3/neraca", { periode }) });
  const unduh = () =>
    data &&
    exportExcel({
      filename: `neraca-limbah-b3-${periode}`,
      kode: "neraca-limbah-b3",
      sheets: [
        {
          name: "Neraca",
          title: "NERACA LIMBAH B3 RUMAH SAKIT (bahan pelaporan SPEED KLH/BPLH)",
          subtitle: `${data.label} · ${tanggal(data.periode.dari)} s.d. ${tanggal(data.periode.sampai)} · satuan kg`,
          columns: [
            { header: "Kode limbah", key: "kode_limbah", width: 12 },
            { header: "Jenis limbah", key: "nama", width: 40 },
            { header: "Kategori", key: "kategori_bahaya", width: 9, format: "number" },
            { header: "Karakteristik", key: "karakteristik", width: 18 },
            { header: "Saldo awal", key: "saldo_awal", width: 12, format: "number" },
            { header: "Dihasilkan", key: "dihasilkan", width: 12, format: "number" },
            { header: "Diserahkan pihak ketiga", key: "diserahkan", width: 14, format: "number" },
            { header: "Diolah sendiri", key: "diolah_sendiri", width: 12, format: "number" },
            { header: "Dimanfaatkan sendiri", key: "dimanfaatkan_sendiri", width: 14, format: "number" },
            { header: "Ditimbun sendiri", key: "ditimbun_sendiri", width: 12, format: "number" },
            { header: "Saldo akhir (disimpan)", key: "saldo_akhir", width: 14, format: "number" },
          ],
          rows: data.baris.map((r) => ({ ...r, karakteristik: r.karakteristik.split(",").map((x) => KARAKTERISTIK[x] ?? x).join(", ") })),
        },
        {
          name: "Penyerahan",
          title: "PENYERAHAN KE PIHAK KETIGA BERIZIN",
          columns: [
            { header: "Kode", key: "kode_limbah", width: 10 },
            { header: "Jenis", key: "jenis_nama", width: 32 },
            { header: "Pengangkut", key: "pengangkut", width: 26 },
            { header: "Izin pengangkut", key: "izin_pengangkut", width: 24 },
            { header: "Penerima", key: "penerima", width: 26 },
            { header: "Izin penerima", key: "izin_penerima", width: 24 },
            { header: "Jumlah manifes", key: "jumlah_manifest", width: 10, format: "number" },
            { header: "Berat (kg)", key: "berat_kg", width: 12, format: "number" },
          ],
          rows: data.penyerahan,
        },
        {
          name: "Manifes",
          title: "DAFTAR MANIFES ELEKTRONIK (FESTRONIK)",
          columns: [
            { header: "No. manifes", key: "no_manifest", width: 22 },
            { header: "Tanggal angkut", key: "tanggal_angkut", width: 14, format: "date" },
            { header: "Kode limbah", key: "kode_limbah", width: 18 },
            { header: "Pengangkut", key: "pengangkut", width: 26 },
            { header: "Penerima", key: "penerima", width: 26 },
            { header: "Status", key: "status", width: 12 },
            { header: "Berat (kg)", key: "berat_kg", width: 12, format: "number" },
          ],
          rows: data.manifest,
        },
        { name: "Per unit", title: "TIMBULAN PER UNIT PENGHASIL", columns: [{ header: "Unit", key: "unit", width: 28 }, { header: "Kode limbah", key: "kode_limbah", width: 12 }, { header: "Berat (kg)", key: "berat_kg", width: 12, format: "number" }], rows: data.per_unit },
      ],
    }).catch((e) => toastGagal(e));
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Periode laporan" className="w-64">
            <Select value={periode} onChange={(e) => setPeriode(e.target.value)} options={semester} />
          </Field>
          <Button variant="ghost" size="icon" aria-label="Muat ulang" onClick={() => refetch()} loading={isFetching}>
            <RefreshCw />
          </Button>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" icon={<Download />} disabled={!data} onClick={unduh}>Unduh Excel</Button>
            <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/neraca-limbah-b3/${periode}`, "_blank", "noopener")}>Cetak</Button>
          </div>
        </div>
        <p className="mt-3 text-xs text-muted">
          SPEED KLH/BPLH belum menyediakan API — data neraca, penyerahan & manifes di sini diinput penanggung jawab limbah di aplikasi SPEED (login AMDALNET/OSS) sesuai SE Dirjen Keslan 2266/2026.
        </p>
      </Card>
      {isLoading ? (
        <Skeleton className="h-40" />
      ) : error || !data ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Dihasilkan" value={kgTeks(data.total.dihasilkan)} hint={`rata-rata ${kgTeks(data.rata_harian_kg)}/hari`} icon={<Scale />} />
            <StatCard label="Diserahkan pihak ketiga" value={kgTeks(data.total.diserahkan)} hint={`${data.manifest.length} manifes`} icon={<Truck />} tone="info" />
            <StatCard label="Dikelola sendiri" value={kgTeks(data.total.diolah_sendiri + data.total.dimanfaatkan_sendiri + data.total.ditimbun_sendiri)} icon={<Factory />} tone="accent" />
            <StatCard label="Saldo akhir di TPS" value={kgTeks(data.total.saldo_akhir)} icon={<Warehouse />} tone={data.total.saldo_akhir > 0 ? "warning" : "success"} />
          </div>
          <Card padded={false}>
            <DataTable
              columns={[
                { key: "k", header: "Jenis limbah", cell: (r: Neraca["baris"][number]) => <div><p className="font-semibold">{r.kode_limbah}</p><p className="text-xs text-muted">{r.nama}</p></div> },
                { key: "a", header: "Saldo awal", align: "right", cell: (r) => kgTeks(r.saldo_awal), hideOnMobile: true },
                { key: "h", header: "Dihasilkan", align: "right", cell: (r) => kgTeks(r.dihasilkan) },
                { key: "s", header: "Diserahkan", align: "right", cell: (r) => kgTeks(r.diserahkan) },
                { key: "o", header: "Dikelola sendiri", align: "right", cell: (r) => kgTeks(r.diolah_sendiri + r.dimanfaatkan_sendiri + r.ditimbun_sendiri), hideOnMobile: true },
                { key: "z", header: "Saldo akhir", align: "right", cell: (r) => kgTeks(r.saldo_akhir) },
              ]}
              rows={data.baris}
              rowKey={(r) => r.jenis_id}
              empty={<EmptyState icon={<Scale />} title="Tidak ada mutasi limbah pada periode ini" />}
            />
          </Card>
        </>
      )}
    </div>
  );
}

// =============================================================================== MASTER
function MasterTab({ kelola }: { kelola: boolean }) {
  const karakter = Object.entries(KARAKTERISTIK).map(([value, label]) => ({ value, label }));
  return (
    <div className="space-y-5">
      <CrudSederhana<{ id: number; kode_limbah: string; nama: string; kategori_bahaya: number; karakteristik: string; batas_simpan_hari: number; batas_simpan_dingin_hari: number | null; aktif: number }>
        endpoint="/limbah-b3/jenis"
        queryKey={K}
        judul="Jenis limbah B3"
        bolehUbah={kelola}
        bolehHapus={kelola}
        catatan="Kode limbah sesuai PP 22/2021 Lampiran IX (mis. A337-1 limbah klinis infeksius). Batas simpan mengikuti rincian teknis/persetujuan lingkungan RS."
        kolom={[
          { key: "k", header: "Kode", cell: (r) => <b>{r.kode_limbah}</b> },
          { key: "n", header: "Nama", cell: (r) => r.nama },
          { key: "c", header: "Kategori", cell: (r) => r.kategori_bahaya, hideOnMobile: true },
          { key: "b", header: "Batas simpan", cell: (r) => `${r.batas_simpan_hari} hari${r.batas_simpan_dingin_hari ? ` (${r.batas_simpan_dingin_hari} bila ≤ 0 °C)` : ""}`, hideOnMobile: true },
          { key: "a", header: "Aktif", cell: (r) => (r.aktif ? "Ya" : "Tidak") },
        ]}
        isian={[
          { key: "kode_limbah", label: "Kode limbah", type: "text", required: true, maxLength: 12 },
          { key: "nama", label: "Nama", type: "text", required: true, maxLength: 150 },
          { key: "kategori_bahaya", label: "Kategori bahaya", type: "select", required: true, options: [{ value: "1", label: "Kategori 1" }, { value: "2", label: "Kategori 2" }], bawaan: "1" },
          { key: "fase", label: "Fase", type: "select", required: true, options: ["PADAT", "CAIR", "LUMPUR", "GAS"].map((x) => ({ value: x, label: x.toLowerCase() })), bawaan: "PADAT" },
          { key: "karakteristik", label: "Karakteristik", type: "multi", required: true, options: karakter },
          { key: "batas_simpan_hari", label: "Batas simpan (hari)", type: "number", required: true },
          { key: "batas_simpan_dingin_hari", label: "Batas simpan bila ≤ 0 °C (infeksius)", type: "number" },
          { key: "sumber_contoh", label: "Contoh sumber/unit", type: "text", lebar: true },
          { key: "urutan", label: "Urutan", type: "number", bawaan: 0 },
          { key: "aktif", label: "Aktif", type: "switch" },
        ]}
      />
      <CrudSederhana<{ id: number; kode: string; nama: string; lokasi: string | null; berpendingin: number; kapasitas_kg: number | null; aktif: number }>
        endpoint="/limbah-b3/tps"
        queryKey={K}
        judul="TPS limbah B3"
        bolehUbah={kelola}
        bolehHapus={kelola}
        kolom={[
          { key: "k", header: "Kode", cell: (r) => <b>{r.kode}</b> },
          { key: "n", header: "Nama", cell: (r) => r.nama },
          { key: "l", header: "Lokasi", cell: (r) => r.lokasi ?? "-", hideOnMobile: true },
          { key: "p", header: "Pendingin", cell: (r) => (r.berpendingin ? "Ya (≤ 0 °C)" : "Tidak") },
          { key: "a", header: "Aktif", cell: (r) => (r.aktif ? "Ya" : "Tidak") },
        ]}
        isian={[
          { key: "kode", label: "Kode", type: "text", required: true, maxLength: 20 },
          { key: "nama", label: "Nama", type: "text", required: true, maxLength: 120 },
          { key: "lokasi", label: "Lokasi", type: "text" },
          { key: "no_persetujuan", label: "No. persetujuan/rincian teknis", type: "text" },
          { key: "kapasitas_kg", label: "Kapasitas (kg)", type: "number" },
          { key: "berpendingin", label: "Ruang pendingin ≤ 0 °C", type: "switch", bawaan: false },
          { key: "aktif", label: "Aktif", type: "switch" },
        ]}
      />
      <CrudSederhana<{ id: number; nama: string; peran: string; no_izin: string; izin_berlaku_sampai: string; status_izin?: { status: string; sisa_hari: number }; aktif: number }>
        endpoint="/limbah-b3/pihak"
        queryKey={K}
        judul="Pihak ketiga berizin"
        bolehUbah={kelola}
        bolehHapus={kelola}
        catatan="Pengangkut (izin pengangkutan/rekomendasi) & pengolah/pengumpul/pemanfaat/penimbun (izin pengelolaan limbah B3). Kosongkan kode limbah izin bila tidak dibatasi."
        kolom={[
          { key: "n", header: "Nama", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.peran.split(",").map((x) => PERAN_PIHAK[x] ?? x).join(", ")}</p></div> },
          { key: "i", header: "No. izin", cell: (r) => r.no_izin, hideOnMobile: true },
          { key: "b", header: "Berlaku s.d.", cell: (r) => <Badge tone={r.status_izin?.status === "KEDALUWARSA" ? "danger" : r.status_izin?.status === "SEGERA" ? "warning" : "success"}>{tanggal(r.izin_berlaku_sampai)}</Badge> },
          { key: "a", header: "Aktif", cell: (r) => (r.aktif ? "Ya" : "Tidak") },
        ]}
        isian={[
          { key: "nama", label: "Nama badan usaha", type: "text", required: true, lebar: true },
          { key: "peran", label: "Peran", type: "multi", required: true, options: Object.entries(PERAN_PIHAK).map(([value, label]) => ({ value, label })) },
          { key: "no_izin", label: "Nomor izin", type: "text", required: true },
          { key: "izin_berlaku_sampai", label: "Izin berlaku sampai", type: "date", required: true },
          { key: "izin_terbit", label: "Tanggal terbit izin", type: "date" },
          { key: "kode_limbah_izin", label: "Kode limbah dalam izin", type: "text", hint: "Pisahkan koma, mis. A337-1, A337-2" },
          { key: "no_kontrak", label: "No. kontrak/PKS", type: "text" },
          { key: "kontrak_berlaku_sampai", label: "Kontrak berlaku sampai", type: "date" },
          { key: "telepon", label: "Telepon", type: "text", maxLength: 20 },
          { key: "email", label: "Email", type: "text", maxLength: 120 },
          { key: "alamat", label: "Alamat", type: "text", lebar: true },
          { key: "aktif", label: "Aktif", type: "switch" },
        ]}
      />
    </div>
  );
}

export function LimbahPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "ringkasan" });
  const kelola = can("limbah_b3.kelola");
  const catat = can("limbah_b3.catat", "limbah_b3.kelola");
  return (
    <div className="space-y-6">
      <PageHeader title="Limbah B3" description="Logbook timbulan, penyimpanan sementara (TPS), manifes pengangkutan ke pihak ketiga berizin, dan neraca per semester untuk pelaporan SPEED KLH/BPLH." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "ringkasan", label: "Ringkasan", icon: <Warehouse /> },
          { value: "logbook", label: "Logbook Timbulan", icon: <ClipboardList /> },
          { value: "manifest", label: "Manifes", icon: <Truck /> },
          { value: "keluar", label: "Pengeluaran TPS", icon: <Factory /> },
          { value: "neraca", label: "Neraca & SPEED", icon: <Scale /> },
          { value: "master", label: "Master", icon: <Settings2 /> },
        ]}
      >
        <TabPanel value="ringkasan" className="pt-5"><RingkasanTab /></TabPanel>
        <TabPanel value="logbook" className="pt-5"><LogbookTab catat={catat} kelola={kelola} /></TabPanel>
        <TabPanel value="manifest" className="pt-5"><ManifestTab kelola={kelola} /></TabPanel>
        <TabPanel value="keluar" className="pt-5"><KeluarTab kelola={kelola} /></TabPanel>
        <TabPanel value="neraca" className="pt-5"><NeracaTab /></TabPanel>
        <TabPanel value="master" className="pt-5"><MasterTab kelola={kelola} /></TabPanel>
      </Tabs>
    </div>
  );
}
