"use client";

/**
 * PEMINJAMAN BERKAS RM FISIK (tracer) — dua tab:
 *   Peminjaman : pinjam (peminjam, unit, keperluan, jatuh tempo) → cetak tracer → kembali; daftar terlambat
 *   Berkas     : register map berkas per pasien × volume (lokasi rak, status aktif/inaktif)
 */
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, BookOpen, FolderOpen, Plus, Printer, Undo2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_KEPERLUAN, useBerkasList, usePeminjamanList, useRingkasan, useRmAction, type Berkas, type Peminjaman } from "./api";

const tambahHari = (n: number) => toInputDate(new Date(Date.now() + n * 86_400_000));

function PeminjamanTab({ kelola }: { kelola: boolean }) {
  const [f, setF] = useUrlState({ status: "DIPINJAM", terlambat: "", q: "" });
  const { data = [], isLoading, error, refetch } = usePeminjamanList(f);
  const action = useRmAction();
  const confirm = useConfirm();
  const [form, setForm] = useState<{ pasien_id: number | null; peminjam_nama: string; unit_id: number | null; keperluan: string; keterangan: string; jatuh_tempo: string } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});

  const pinjam = async () => {
    if (!form) return;
    // Semua kolom diperiksa sekaligus → pesan di bawah tiap kolom.
    const salah: Record<string, string> = {};
    if (!form.pasien_id) salah.pasien_id = "Pasien wajib dipilih";
    if (!form.peminjam_nama.trim()) salah.peminjam_nama = "Nama peminjam wajib diisi";
    if (!form.jatuh_tempo) salah.jatuh_tempo = "Jatuh tempo kembali wajib diisi";
    else if (form.jatuh_tempo < toInputDate()) salah.jatuh_tempo = "Jatuh tempo tidak boleh sebelum hari ini";
    setErr(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      const r = (await action.mutateAsync({ path: "/retensi-rm/peminjaman", body: { ...form, peminjam_nama: form.peminjam_nama.trim(), keterangan: form.keterangan || null } })) as Peminjaman;
      toast.success(`Berkas dipinjam (${r.no_pinjam})`);
      setForm(null);
      window.open(`/cetak/tracer-rm/${r.id}`, "_blank");
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const kembali = async (r: Peminjaman) => {
    const ok = await confirm({ title: `Terima kembali berkas ${r.no_rm}?`, reason: true, reasonLabel: "Kondisi berkas saat kembali (mis. lengkap)", confirmText: "Terima" });
    if (!ok || ok === true) return;
    try {
      await action.mutateAsync({ path: `/retensi-rm/peminjaman/${r.id}/kembali`, body: { kondisi: ok.reason } });
      toast.success("Berkas dikembalikan");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const cols: Column<Peminjaman>[] = [
    { key: "no", header: "No. pinjam", cell: (r) => <span className="font-mono text-xs">{r.no_pinjam}</span> },
    {
      key: "pasien",
      header: "Berkas",
      cell: (r) => (
        <span>
          <span className="font-semibold">
            {r.no_rm} · {r.nama}
          </span>
          <span className="block text-xs text-muted">
            Vol. {r.volume}
            {r.lokasi && ` · ${r.lokasi}`}
          </span>
        </span>
      ),
    },
    { key: "peminjam", header: "Peminjam", cell: (r) => `${r.peminjam_nama}${r.unit_nama ? ` · ${r.unit_nama}` : ""}` },
    { key: "keperluan", header: "Keperluan", cell: (r) => LABEL_KEPERLUAN[r.keperluan] ?? r.keperluan, hideOnMobile: true },
    { key: "tempo", header: "Jatuh tempo", cell: (r) => tanggal(r.jatuh_tempo) },
    {
      key: "status",
      header: "Status",
      cell: (r) =>
        r.status === "KEMBALI" ? <Badge tone="success">Kembali {tanggal(r.waktu_kembali)}</Badge> : r.hari_terlambat > 0 ? <Badge tone="danger">Terlambat {r.hari_terlambat} hari</Badge> : <Badge tone="warning">Dipinjam</Badge>,
    },
    {
      key: "aksi",
      header: "",
      cell: (r) => (
        <span className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" icon={<Printer />} aria-label="Cetak tracer" onClick={() => window.open(`/cetak/tracer-rm/${r.id}`, "_blank")} />
          {kelola && r.status === "DIPINJAM" && (
            <Button size="sm" variant="outline" icon={<Undo2 />} onClick={() => kembali(r)}>
              Kembali
            </Button>
          )}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status" className="w-40">
            <Select value={f.status} onChange={(e) => setF({ status: e.target.value })} placeholder="Semua" options={[{ value: "DIPINJAM", label: "Dipinjam" }, { value: "KEMBALI", label: "Kembali" }]} />
          </Field>
          <Field label="Keterlambatan" className="w-44">
            <Select value={f.terlambat} onChange={(e) => setF({ terlambat: e.target.value })} placeholder="Semua" options={[{ value: "true", label: "Hanya terlambat" }]} />
          </Field>
          <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="No. RM / nama / peminjam" className="w-full sm:w-64" />
          {kelola && (
            <Button className="ml-auto" icon={<Plus />} onClick={() => { setErr({}); setForm({ pasien_id: null, peminjam_nama: "", unit_id: null, keperluan: "PELAYANAN", keterangan: "", jatuh_tempo: tambahHari(2) }); }}>
              Pinjam berkas
            </Button>
          )}
        </div>
      </Card>
      <Card padded={false}>
        <DataTable columns={cols} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} rowClassName={(r) => (r.status === "DIPINJAM" && r.hari_terlambat > 0 ? "bg-danger-soft/40" : undefined)} empty={<EmptyState icon={<BookOpen />} title="Tidak ada peminjaman" />} />
      </Card>
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title="Pinjam Berkas Rekam Medis"
        description="Berkas volume terakhir pasien dipinjamkan; bila belum terdaftar, berkas volume 1 dibuat otomatis."
        onSubmit={pinjam}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Pinjam & cetak tracer
            </Button>
          </>
        }
      >
        {form && (
          <div className="space-y-4">
            <Field label="Pasien" required error={err.pasien_id || err.berkas_id}>
              <Combobox<number> endpoint="/pasien/options" minChars={2} value={form.pasien_id} onChange={(v) => setForm({ ...form, pasien_id: v })} placeholder="Cari nama / No. RM" />
            </Field>
            <FormGrid cols={2}>
              <Field label="Nama peminjam" required error={err.peminjam_nama}>
                <Input value={form.peminjam_nama} maxLength={120} onChange={(e) => setForm({ ...form, peminjam_nama: e.target.value })} />
              </Field>
              <Field label="Unit peminjam" error={err.unit_id}>
                <Combobox<number> endpoint="/master/unit/options" value={form.unit_id} onChange={(v) => setForm({ ...form, unit_id: v })} placeholder="Pilih unit" />
              </Field>
              <Field label="Keperluan" error={err.keperluan}>
                <Select value={form.keperluan} onChange={(e) => setForm({ ...form, keperluan: e.target.value })} options={Object.entries(LABEL_KEPERLUAN).map(([value, label]) => ({ value, label }))} />
              </Field>
              <Field label="Jatuh tempo kembali" required error={err.jatuh_tempo}>
                <Input type="date" min={toInputDate()} value={form.jatuh_tempo} onChange={(e) => setForm({ ...form, jatuh_tempo: e.target.value })} />
              </Field>
            </FormGrid>
            <Field label="Keterangan" error={err.keterangan}>
              <Textarea rows={2} maxLength={255} value={form.keterangan} onChange={(e) => setForm({ ...form, keterangan: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}

function BerkasTab({ kelola }: { kelola: boolean }) {
  const [f, setF] = useUrlState({ bq: "", bstatus: "" });
  const { data = [], isLoading, error, refetch } = useBerkasList({ q: f.bq, status: f.bstatus });
  const action = useRmAction();
  const [form, setForm] = useState<{ pasien_id: number | null; lokasi: string; tanggal_terakhir: string; catatan: string } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    if (!form) return;
    const salah: Record<string, string> = {};
    if (!form.pasien_id) salah.pasien_id = "Pasien wajib dipilih";
    if (form.tanggal_terakhir && form.tanggal_terakhir > toInputDate()) salah.tanggal_terakhir = "Kunjungan terakhir tidak boleh melebihi hari ini";
    setErr(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      await action.mutateAsync({ path: "/retensi-rm/berkas", body: { pasien_id: form.pasien_id, lokasi: form.lokasi || null, tanggal_terakhir: form.tanggal_terakhir || null, catatan: form.catatan || null } });
      toast.success("Berkas didaftarkan");
      setForm(null);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const cols: Column<Berkas>[] = [
    { key: "rm", header: "No. RM", cell: (r) => <span className="font-mono">{r.no_rm}</span> },
    { key: "nama", header: "Nama", cell: (r) => r.nama },
    { key: "vol", header: "Vol.", align: "center", cell: (r) => r.volume },
    { key: "lokasi", header: "Lokasi", cell: (r) => r.lokasi ?? "-" },
    { key: "status", header: "Status", cell: (r) => <Badge tone={r.status === "AKTIF" ? "success" : r.status === "INAKTIF" ? "warning" : "danger"}>{r.status}</Badge> },
    { key: "pinjam", header: "Peminjaman", cell: (r) => (r.sedang_dipinjam ? `${r.peminjam_nama} (s.d. ${tanggal(r.jatuh_tempo)})` : "-"), hideOnMobile: true },
  ];
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status" className="w-40">
            <Select value={f.bstatus} onChange={(e) => setF({ bstatus: e.target.value })} placeholder="Semua" options={[{ value: "AKTIF", label: "Aktif" }, { value: "INAKTIF", label: "Inaktif" }, { value: "DIMUSNAHKAN", label: "Dimusnahkan" }]} />
          </Field>
          <SearchInput value={f.bq} onChange={(bq) => setF({ bq })} placeholder="No. RM / nama / rak" className="w-full sm:w-64" />
          {kelola && (
            <Button className="ml-auto" variant="outline" icon={<Plus />} onClick={() => { setErr({}); setForm({ pasien_id: null, lokasi: "", tanggal_terakhir: "", catatan: "" }); }}>
              Daftarkan berkas
            </Button>
          )}
        </div>
      </Card>
      <Card padded={false}>
        <DataTable columns={cols} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<FolderOpen />} title="Belum ada berkas terdaftar" />} />
      </Card>
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title="Daftarkan Berkas Fisik"
        description="Volume berikutnya dibuat otomatis untuk pasien yang sudah punya berkas."
        onSubmit={simpan}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        {form && (
          <div className="space-y-4">
            <Field label="Pasien" required error={err.pasien_id}>
              <Combobox<number> endpoint="/pasien/options" minChars={2} value={form.pasien_id} onChange={(v) => setForm({ ...form, pasien_id: v })} placeholder="Cari nama / No. RM" />
            </Field>
            <FormGrid cols={2}>
              <Field label="Lokasi rak" error={err.lokasi}>
                <Input value={form.lokasi} maxLength={60} onChange={(e) => setForm({ ...form, lokasi: e.target.value })} />
              </Field>
              <Field label="Kunjungan terakhir (berkas lama)" hint="Kosong = ikut data kunjungan SIMRS" error={err.tanggal_terakhir}>
                <Input type="date" max={toInputDate()} value={form.tanggal_terakhir} onChange={(e) => setForm({ ...form, tanggal_terakhir: e.target.value })} />
              </Field>
            </FormGrid>
            <Field label="Catatan" error={err.catatan || err.volume}>
              <Input value={form.catatan} maxLength={255} onChange={(e) => setForm({ ...form, catatan: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}

export function BerkasRmPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "pinjam" });
  const ring = useRingkasan();
  const kelola = can("berkas_rm.kelola");
  return (
    <div className="space-y-6">
      <PageHeader title="Peminjaman Berkas Rekam Medis" description={`Tracer berkas fisik, jatuh tempo pengembalian, dan register map berkas. Hari ini ${tanggalJam(new Date())}.`} />
      {ring.data && (
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Sedang dipinjam" value={angka(ring.data.dipinjam)} icon={<BookOpen />} tone="info" />
          <StatCard label="Terlambat kembali" value={angka(ring.data.terlambat)} icon={<AlertTriangle />} tone="danger" />
          <StatCard label="Berkas inaktif" value={angka(ring.data.berkas_inaktif)} icon={<FolderOpen />} tone="warning" />
        </div>
      )}
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "pinjam", label: "Peminjaman", icon: <BookOpen /> },
          { value: "berkas", label: "Register Berkas", icon: <FolderOpen /> },
        ]}
      >
        <TabPanel value="pinjam" className="pt-5">
          <PeminjamanTab kelola={kelola} />
        </TabPanel>
        <TabPanel value="berkas" className="pt-5">
          <BerkasTab kelola={kelola} />
        </TabPanel>
      </Tabs>
    </div>
  );
}
