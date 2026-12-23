"use client";

/**
 * BAHAN B3 & MSDS — master bahan berbahaya (piktogram GHS, kata sinyal, penanganan tumpahan, P3K) dengan
 * berkas Lembar Data Keselamatan (MSDS/SDS), dan inventaris B3 per unit (Permenkes 66/2016 lampiran D).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { FlaskConical, Pencil, Plus, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { useUnitOptions } from "@/features/cssd/shared";
import { CrudSederhana } from "./crud-sederhana";
import { useAksi } from "./api";

const K = "mfk-b3";
const GHS: Record<string, string> = { MUDAH_MELEDAK: "Mudah meledak", MUDAH_MENYALA: "Mudah menyala", OKSIDATOR: "Oksidator", GAS_BERTEKANAN: "Gas bertekanan", KOROSIF: "Korosif", TOKSIK_AKUT: "Toksik akut", IRITAN: "Iritan / berbahaya", BAHAYA_KESEHATAN: "Bahaya kesehatan", BAHAYA_LINGKUNGAN: "Bahaya lingkungan" };
const MSDS: Record<string, { label: string; tone: "success" | "danger" | "warning" }> = { ADA: { label: "MSDS ada", tone: "success" }, TIDAK_ADA: { label: "MSDS belum ada", tone: "danger" }, TANPA_TANGGAL: { label: "MSDS tanpa tanggal revisi", tone: "warning" }, PERLU_TINJAU: { label: "MSDS > 5 tahun", tone: "warning" } };
type Bahan = { id: number; nama: string; nama_dagang: string | null; no_cas: string | null; ghs: string; kata_sinyal: string; msds_tanggal: string | null; msds_status?: string; apd: string | null; penanganan_tumpahan: string | null; pertolongan_pertama: string | null; aktif: number };
type Inv = { id: number; bahan_id: number; bahan_nama: string; unit_id: number; unit_nama: string; lokasi_simpan: string; jumlah: number; satuan: string; jumlah_maks: number | null; tanggal_cek: string; msds_status: string; melebihi_batas: boolean; umur_cek_hari: number; ghs: string };
type Ringkasan = { bahan_aktif: number; inventaris: number; unit: number; msds_bermasalah: { id: number; nama: string; msds_status: string }[]; melebihi_batas: Inv[]; belum_dicek: Inv[] };

function InventarisTab({ ubah }: { ubah: boolean }) {
  const units = useUnitOptions();
  const aksi = useAksi(K);
  const confirm = useConfirm();
  const [unit, setUnit] = useState("");
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "inv", unit], queryFn: () => api.get<Inv[]>("/mfk/b3/inventaris", { unit_id: unit || undefined }) });
  const ring = useQuery({ queryKey: [K, "ringkasan"], queryFn: () => api.get<Ringkasan>("/mfk/b3/ringkasan") });
  const [form, setForm] = useState<{ id: number | null; bahan_id: number | null; unit_id: string; lokasi_simpan: string; jumlah: number | ""; satuan: string; jumlah_maks: number | ""; tanggal_cek: string } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    if (!form) return;
    const salah: Record<string, string> = {};
    if (!form.id && !form.bahan_id) salah.bahan_id = "Bahan B3 wajib dipilih";
    if (!form.id && !form.unit_id) salah.unit_id = "Unit wajib dipilih";
    if (form.jumlah === "") salah.jumlah = "Jumlah wajib diisi";
    else if (Number(form.jumlah) < 0) salah.jumlah = "Jumlah tidak boleh negatif";
    if (!form.satuan.trim()) salah.satuan = "Satuan wajib diisi";
    if (!form.tanggal_cek) salah.tanggal_cek = "Tanggal pengecekan wajib diisi";
    setErr(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    const body = { lokasi_simpan: form.lokasi_simpan, jumlah: form.jumlah, satuan: form.satuan, jumlah_maks: form.jumlah_maks === "" ? null : form.jumlah_maks, tanggal_cek: form.tanggal_cek };
    try {
      await aksi.mutateAsync(form.id ? { method: "patch", path: `/mfk/b3/inventaris/${form.id}`, body } : { path: "/mfk/b3/inventaris", body: { ...body, bahan_id: form.bahan_id, unit_id: Number(form.unit_id) } });
      toast.success("Inventaris tersimpan");
      setForm(null);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const r = ring.data;
  return (
    <div className="space-y-5">
      {r && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Bahan B3 aktif" value={angka(r.bahan_aktif)} hint={`${r.inventaris} lokasi simpan di ${r.unit} unit`} icon={<FlaskConical />} />
          <StatCard label="MSDS bermasalah" value={angka(r.msds_bermasalah.length)} icon={<FlaskConical />} tone={r.msds_bermasalah.length ? "danger" : "success"} />
          <StatCard label="Melebihi batas simpan" value={angka(r.melebihi_batas.length)} icon={<FlaskConical />} tone={r.melebihi_batas.length ? "warning" : "success"} />
          <StatCard label="Belum dicek > 6 bulan" value={angka(r.belum_dicek.length)} icon={<FlaskConical />} tone={r.belum_dicek.length ? "warning" : "success"} />
        </div>
      )}
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Unit" className="w-60"><Select value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="Semua unit" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} /></Field>
          {ubah && <Button className="ml-auto" icon={<Plus />} onClick={() => { setErr({}); setForm({ id: null, bahan_id: null, unit_id: unit, lokasi_simpan: "", jumlah: "", satuan: "", jumlah_maks: "", tanggal_cek: toInputDate() }); }}>Tambah inventaris</Button>}
        </div>
        <DataTable
          columns={[
            { key: "b", header: "Bahan", cell: (x: Inv) => <div><p className="font-semibold">{x.bahan_nama}</p><p className="text-xs text-muted">{x.ghs.split(",").map((g) => GHS[g] ?? g).join(", ")}</p></div> },
            { key: "u", header: "Unit / lokasi", cell: (x) => `${x.unit_nama}${x.lokasi_simpan ? ` · ${x.lokasi_simpan}` : ""}` },
            { key: "j", header: "Jumlah", align: "right", cell: (x) => <span className={x.melebihi_batas ? "font-semibold text-danger" : undefined}>{angka(x.jumlah, 2)} {x.satuan}{x.jumlah_maks != null ? ` / maks ${angka(x.jumlah_maks, 2)}` : ""}</span> },
            { key: "c", header: "Dicek", cell: (x) => <span className={x.umur_cek_hari > 180 ? "text-warning" : undefined}>{tanggal(x.tanggal_cek)}</span>, hideOnMobile: true },
            { key: "m", header: "MSDS", cell: (x) => <Badge tone={MSDS[x.msds_status].tone}>{MSDS[x.msds_status].label}</Badge>, hideOnMobile: true },
            ...(ubah ? [{ key: "x", header: "", align: "right" as const, cell: (x: Inv) => (
              <div className="flex justify-end gap-1">
                <Button size="icon" variant="ghost" aria-label="Ubah" onClick={() => { setErr({}); setForm({ id: x.id, bahan_id: x.bahan_id, unit_id: String(x.unit_id), lokasi_simpan: x.lokasi_simpan, jumlah: Number(x.jumlah), satuan: x.satuan, jumlah_maks: x.jumlah_maks == null ? "" : Number(x.jumlah_maks), tanggal_cek: toInputDate() }); }}><Pencil /></Button>
                <Button size="icon" variant="ghost" aria-label="Hapus" onClick={async () => { if (!(await confirm({ title: `Hapus ${x.bahan_nama} dari inventaris ${x.unit_nama}?`, tone: "danger" }))) return; try { await aksi.mutateAsync({ method: "delete", path: `/mfk/b3/inventaris/${x.id}` }); toast.success("Dihapus"); } catch (e) { toastGagal(e); } }}><Trash2 /></Button>
              </div>
            ) }] : []),
          ]}
          rows={data}
          rowKey={(x) => x.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          empty={<EmptyState icon={<FlaskConical />} title="Belum ada inventaris B3" />}
        />
      </Card>
      <Modal open={Boolean(form)} onOpenChange={(o) => !o && setForm(null)} title={form?.id ? "Perbarui inventaris B3" : "Tambah inventaris B3"} onSubmit={simpan} footer={<><Button variant="ghost" onClick={() => setForm(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {form && (
          <FormGrid cols={2}>
            {!form.id && <Field label="Bahan B3" required error={err.bahan_id} className="sm:col-span-2"><Combobox<number> endpoint="/mfk/b3/bahan/options" value={form.bahan_id} onChange={(v) => setForm({ ...form, bahan_id: v })} /></Field>}
            {!form.id && <Field label="Unit" required error={err.unit_id}><Select value={form.unit_id} onChange={(e) => setForm({ ...form, unit_id: e.target.value })} placeholder="Pilih" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} /></Field>}
            <Field label="Lokasi simpan"><Input value={form.lokasi_simpan} maxLength={150} placeholder="Lemari B3 / rak" onChange={(e) => setForm({ ...form, lokasi_simpan: e.target.value })} /></Field>
            <Field label="Jumlah" required error={err.jumlah}><AngkaInput value={form.jumlah} onChange={(v) => setForm({ ...form, jumlah: v })} /></Field>
            <Field label="Satuan" required error={err.satuan}><Input value={form.satuan} maxLength={20} placeholder="L, kg, botol" onChange={(e) => setForm({ ...form, satuan: e.target.value })} /></Field>
            <Field label="Batas simpan maksimal"><AngkaInput value={form.jumlah_maks} onChange={(v) => setForm({ ...form, jumlah_maks: v })} /></Field>
            <Field label="Tanggal pengecekan" required error={err.tanggal_cek}><Input type="date" value={form.tanggal_cek} max={toInputDate()} onChange={(e) => setForm({ ...form, tanggal_cek: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

function BahanTab({ kelola }: { kelola: boolean }) {
  const [msds, setMsds] = useState<Bahan | null>(null);
  return (
    <div className="space-y-4">
      <Alert tone="info">Unggah Lembar Data Keselamatan (MSDS/SDS) tiap bahan melalui tombol MSDS. Petugas wajib dapat mengakses MSDS terbaru di unit (Permenkes 66/2016).</Alert>
      <CrudSederhana<Bahan>
        endpoint="/mfk/b3/bahan"
        queryKey={K}
        judul="Bahan B3"
        bolehUbah={kelola}
        bolehHapus={kelola}
        kolom={[
          { key: "n", header: "Bahan", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{[r.nama_dagang, r.no_cas && `CAS ${r.no_cas}`].filter(Boolean).join(" · ")}</p></div> },
          { key: "g", header: "Bahaya (GHS)", cell: (r) => <div className="flex flex-wrap gap-1">{r.ghs.split(",").map((g) => <Badge key={g} tone="warning">{GHS[g] ?? g}</Badge>)}{r.kata_sinyal === "BAHAYA" && <Badge tone="danger">BAHAYA</Badge>}</div>, hideOnMobile: true },
          { key: "m", header: "MSDS", cell: (r) => <Button size="sm" variant="outline" onClick={() => setMsds(r)}>{r.msds_status ? MSDS[r.msds_status].label : "MSDS"}</Button> },
        ]}
        isian={[
          { key: "nama", label: "Nama bahan", type: "text", required: true, maxLength: 150 },
          { key: "nama_dagang", label: "Nama dagang", type: "text", maxLength: 150 },
          { key: "no_cas", label: "Nomor CAS", type: "text", maxLength: 20, hint: "mis. 7681-52-9" },
          { key: "produsen", label: "Produsen", type: "text", maxLength: 150 },
          { key: "ghs", label: "Piktogram bahaya GHS", type: "multi", required: true, options: Object.entries(GHS).map(([value, label]) => ({ value, label })) },
          { key: "kata_sinyal", label: "Kata sinyal", type: "select", required: true, options: [{ value: "BAHAYA", label: "Bahaya" }, { value: "PERINGATAN", label: "Peringatan" }, { value: "TIDAK_ADA", label: "Tidak ada" }], bawaan: "PERINGATAN" },
          { key: "msds_tanggal", label: "Tanggal revisi MSDS", type: "date" },
          { key: "apd", label: "APD wajib", type: "text" },
          { key: "penyimpanan", label: "Syarat penyimpanan", type: "text" },
          { key: "penanganan_tumpahan", label: "Penanganan tumpahan", type: "textarea" },
          { key: "pertolongan_pertama", label: "Pertolongan pertama", type: "textarea" },
          { key: "aktif", label: "Aktif", type: "switch" },
        ]}
      />
      <Drawer open={Boolean(msds)} onOpenChange={(o) => !o && setMsds(null)} title={msds ? `MSDS — ${msds.nama}` : ""}>
        {msds && <LampiranPanel entitas="b3_bahan" entitasId={msds.id} title="Lembar Data Keselamatan (MSDS/SDS)" canUpload={kelola} accept="application/pdf,image/*" jenisOptions={["MSDS/SDS", "Label", "Lainnya"]} />}
      </Drawer>
    </div>
  );
}

export function B3Page() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "inventaris" });
  return (
    <div className="space-y-6">
      <PageHeader title="Bahan B3 & MSDS" description="Inventaris bahan berbahaya & beracun per unit, piktogram GHS, dan Lembar Data Keselamatan (MSDS) — pengelolaan B3 aspek K3 (Permenkes 66/2016)." />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "inventaris", label: "Inventaris per unit" }, { value: "bahan", label: "Master bahan & MSDS" }]}>
        <TabPanel value="inventaris" className="pt-5"><InventarisTab ubah={can("b3.inventaris", "b3.kelola")} /></TabPanel>
        <TabPanel value="bahan" className="pt-5"><BahanTab kelola={can("b3.kelola")} /></TabPanel>
      </Tabs>
    </div>
  );
}
