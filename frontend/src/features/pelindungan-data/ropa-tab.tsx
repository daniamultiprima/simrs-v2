"use client";

/**
 * ROPA — Catatan Kegiatan Pemrosesan Data Pribadi (UU 27/2022 Ps. 31; PP 33/2026).
 * Dasar pemrosesan PERSETUJUAN wajib ditautkan ke templat consent (modul Persetujuan).
 */
import { useState } from "react";
import { toast } from "sonner";
import { BookLock, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { TanggalInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_DASAR, STATUS_DPIA, STATUS_ROPA, useOpsiPdp, useProsesorList, usePdpAction, useRopa, useRopaList, type DasarPemrosesan, type Ropa } from "./api";

type Form = {
  kode: string; nama: string; unit_pemilik: string; tujuan: string; dasar_pemrosesan: DasarPemrosesan | ""; dasar_hukum: string; consent_template_kode: string;
  kategori_subjek: string; kategori_data: string; data_spesifik: boolean; data_anak: boolean; sumber_data: string; sistem: string; penerima: string;
  transfer_luar_negeri: boolean; negara_tujuan: string; retensi: string; langkah_keamanan: string; perlu_dpia: boolean; status: string; ditinjau_at: string; tinjau_berikut: string; prosesor_ids: number[];
};
const kosong: Form = {
  kode: "", nama: "", unit_pemilik: "", tujuan: "", dasar_pemrosesan: "", dasar_hukum: "", consent_template_kode: "", kategori_subjek: "", kategori_data: "", data_spesifik: false, data_anak: false,
  sumber_data: "", sistem: "", penerima: "", transfer_luar_negeri: false, negara_tujuan: "", retensi: "", langkah_keamanan: "", perlu_dpia: false, status: "DRAF", ditinjau_at: "", tinjau_berikut: "", prosesor_ids: [],
};
const daftar = (s: string) => s.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);

function RopaForm({ id, onClose }: { id: number | null | "baru"; onClose: () => void }) {
  const isEdit = typeof id === "number";
  const { data: ropa } = useRopa(isEdit ? id : null);
  const { data: opsi } = useOpsiPdp();
  const { data: prosesor } = useProsesorList();
  const act = usePdpAction();
  const [f, setF] = useState<Form | null>(isEdit ? null : kosong);
  const [err, setErr] = useState<Record<string, string>>({});
  if (isEdit && ropa && !f) {
    setF({
      ...kosong,
      ...Object.fromEntries(Object.entries(ropa).map(([k, v]) => [k, v ?? ""])),
      kategori_subjek: (ropa.kategori_subjek ?? []).join("\n"),
      kategori_data: (ropa.kategori_data ?? []).join("\n"),
      data_spesifik: Boolean(ropa.data_spesifik), data_anak: Boolean(ropa.data_anak), transfer_luar_negeri: Boolean(ropa.transfer_luar_negeri), perlu_dpia: Boolean(ropa.perlu_dpia),
      prosesor_ids: (ropa.prosesor ?? []).map((p) => p.id),
    } as Form);
  }
  const set = (p: Partial<Form>) => setF((x) => (x ? { ...x, ...p } : x));
  const simpan = async () => {
    if (!f) return;
    setErr({});
    const body = { ...f, kategori_subjek: daftar(f.kategori_subjek), kategori_data: daftar(f.kategori_data), dasar_pemrosesan: f.dasar_pemrosesan || undefined };
    try {
      await act.mutateAsync(isEdit ? { method: "patch", path: `/pelindungan-data/ropa/${id}`, body } : { path: "/pelindungan-data/ropa", body });
      toast.success("Kegiatan pemrosesan disimpan");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="xl" title={isEdit ? `Ubah ROPA ${ropa?.kode ?? ""}` : "Tambah kegiatan pemrosesan"} onSubmit={simpan} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={act.isPending} disabled={!f}>Simpan</Button></>}>
      {!f ? null : (
        <div className="space-y-6">
          <FormSection title="Kegiatan">
            <FormGrid cols={3}>
              <Field label="Kode" required error={err.kode} hint="mis. ROPA-07"><Input value={f.kode} onChange={(e) => set({ kode: e.target.value.toUpperCase() })} /></Field>
              <Field label="Nama kegiatan" required error={err.nama} className="sm:col-span-2"><Input value={f.nama} onChange={(e) => set({ nama: e.target.value })} /></Field>
              <Field label="Unit pemilik proses" error={err.unit_pemilik}><Input value={f.unit_pemilik} onChange={(e) => set({ unit_pemilik: e.target.value })} /></Field>
              <Field label="Status" error={err.status}><Select value={f.status} onChange={(e) => set({ status: e.target.value })} options={Object.entries(STATUS_ROPA).map(([value, v]) => ({ value, label: v.label }))} /></Field>
              <Field label="Sistem / modul" error={err.sistem}><Input value={f.sistem} onChange={(e) => set({ sistem: e.target.value })} placeholder="mis. RME, Portal Pasien" /></Field>
              <Field label="Tujuan pemrosesan" required error={err.tujuan} className="sm:col-span-3"><Textarea rows={2} value={f.tujuan} onChange={(e) => set({ tujuan: e.target.value })} /></Field>
            </FormGrid>
          </FormSection>
          <FormSection title="Dasar pemrosesan (UU PDP Ps. 20)">
            <FormGrid cols={3}>
              <Field label="Dasar pemrosesan" required error={err.dasar_pemrosesan}>
                <Select value={f.dasar_pemrosesan} placeholder="Pilih…" onChange={(e) => set({ dasar_pemrosesan: e.target.value as DasarPemrosesan })} options={Object.entries(LABEL_DASAR).map(([value, label]) => ({ value, label }))} />
              </Field>
              <Field label="Templat persetujuan (consent)" required={f.dasar_pemrosesan === "PERSETUJUAN"} error={err.consent_template_kode}>
                <Select value={f.consent_template_kode} placeholder="— tidak ada —" onChange={(e) => set({ consent_template_kode: e.target.value })} options={(opsi?.consent_template ?? []).map((c) => ({ value: c.kode, label: c.nama }))} />
              </Field>
              <Field label="Regulasi pendukung" error={err.dasar_hukum}><Input value={f.dasar_hukum} onChange={(e) => set({ dasar_hukum: e.target.value })} placeholder="mis. Permenkes 24/2022" /></Field>
            </FormGrid>
          </FormSection>
          <FormSection title="Data & subjek">
            <FormGrid cols={3}>
              <Field label="Kategori subjek" hint="Satu per baris" error={err.kategori_subjek}><Textarea rows={3} value={f.kategori_subjek} onChange={(e) => set({ kategori_subjek: e.target.value })} /></Field>
              <Field label="Kategori data" hint="Satu per baris" error={err.kategori_data}><Textarea rows={3} value={f.kategori_data} onChange={(e) => set({ kategori_data: e.target.value })} /></Field>
              <div className="space-y-2 pt-6">
                <Checkbox checked={f.data_spesifik} onChange={(e) => set({ data_spesifik: e.target.checked })} label="Data pribadi spesifik (kesehatan, biometrik, ...)" />
                <Checkbox checked={f.data_anak} onChange={(e) => set({ data_anak: e.target.checked })} label="Data anak" />
                <Checkbox checked={f.perlu_dpia} onChange={(e) => set({ perlu_dpia: e.target.checked })} label="Wajib DPIA (risiko tinggi)" />
              </div>
              <Field label="Sumber data" error={err.sumber_data}><Input value={f.sumber_data} onChange={(e) => set({ sumber_data: e.target.value })} /></Field>
              <Field label="Penerima / pihak ketiga" error={err.penerima} className="sm:col-span-2"><Input value={f.penerima} onChange={(e) => set({ penerima: e.target.value })} /></Field>
              <Field label="Transfer ke luar negeri"><Checkbox checked={f.transfer_luar_negeri} onChange={(e) => set({ transfer_luar_negeri: e.target.checked })} label="Ya" /></Field>
              <Field label="Negara tujuan" required={f.transfer_luar_negeri} error={err.negara_tujuan}><Input value={f.negara_tujuan} disabled={!f.transfer_luar_negeri} onChange={(e) => set({ negara_tujuan: e.target.value })} /></Field>
              <Field label="Masa retensi" error={err.retensi}><Input value={f.retensi} onChange={(e) => set({ retensi: e.target.value })} /></Field>
              <Field label="Langkah keamanan" required={f.data_spesifik && f.status === "AKTIF"} error={err.langkah_keamanan} className="sm:col-span-3"><Textarea rows={2} value={f.langkah_keamanan} onChange={(e) => set({ langkah_keamanan: e.target.value })} /></Field>
            </FormGrid>
          </FormSection>
          <FormSection title="Prosesor pihak ketiga & peninjauan">
            <div className="flex flex-wrap gap-3">
              {(prosesor?.data ?? []).map((p) => (
                <Checkbox key={p.id} checked={f.prosesor_ids.includes(p.id)} onChange={(e) => set({ prosesor_ids: e.target.checked ? [...f.prosesor_ids, p.id] : f.prosesor_ids.filter((x) => x !== p.id) })} label={p.nama} />
              ))}
              {!prosesor?.data.length && <p className="text-sm text-muted">Belum ada prosesor terdaftar (tab Prosesor & PKS).</p>}
            </div>
            <FormGrid cols={3}>
              <Field label="Terakhir ditinjau" error={err.ditinjau_at}><TanggalInput value={f.ditinjau_at} onChange={(v) => set({ ditinjau_at: v })} /></Field>
              <Field label="Tinjau berikutnya" error={err.tinjau_berikut}><TanggalInput value={f.tinjau_berikut} onChange={(v) => set({ tinjau_berikut: v })} /></Field>
            </FormGrid>
          </FormSection>
        </div>
      )}
    </Modal>
  );
}

export function RopaTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const { data, isLoading, error, refetch } = useRopaList({ q, status });
  const act = usePdpAction();
  const [form, setForm] = useState<number | "baru" | null>(null);
  const kelola = can("pdp.kelola");
  const hapus = async (r: Ropa) => {
    if (!(await confirm({ title: `Hapus ${r.kode}?`, description: "Catatan pemrosesan disembunyikan (soft delete) & tercatat di jejak audit.", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await act.mutateAsync({ method: "delete", path: `/pelindungan-data/ropa/${r.id}` });
      toast.success("ROPA dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };
  const cols: Column<Ropa>[] = [
    { key: "kode", header: "Kode", cell: (r) => <span className="font-mono text-xs">{r.kode}</span> },
    { key: "nama", header: "Kegiatan", cell: (r) => (<div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.unit_pemilik ?? "-"}</p></div>) },
    { key: "dasar", header: "Dasar", cell: (r) => <span className="text-xs">{LABEL_DASAR[r.dasar_pemrosesan]}{r.consent_template_kode ? ` · consent ${r.consent_template_kode}` : ""}</span>, hideOnMobile: true },
    { key: "spesifik", header: "Data", cell: (r) => (<div className="flex flex-wrap gap-1">{r.data_spesifik ? <Badge tone="danger">Spesifik</Badge> : null}{r.data_anak ? <Badge tone="warning">Anak</Badge> : null}{r.transfer_luar_negeri ? <Badge tone="accent">Luar negeri</Badge> : null}</div>), hideOnMobile: true },
    { key: "prosesor", header: "Prosesor", cell: (r) => <span className="text-xs">{r.prosesor_nama ?? "-"}</span>, hideOnMobile: true },
    { key: "dpia", header: "DPIA", cell: (r) => (r.perlu_dpia ? (r.dpia_status ? <StatusBadge status={r.dpia_status} map={STATUS_DPIA} /> : <Badge tone="danger">Belum ada</Badge>) : <span className="text-xs text-muted">Tidak wajib</span>) },
    { key: "tinjau", header: "Tinjau berikut", cell: (r) => tanggal(r.tinjau_berikut), hideOnMobile: true },
    { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_ROPA} /> },
    ...(kelola ? [{ key: "aksi", header: "", align: "right" as const, cell: (r: Ropa) => (<div className="flex justify-end gap-1"><Button size="icon-sm" variant="ghost" aria-label="Ubah" onClick={() => setForm(r.id)}><Pencil /></Button><Button size="icon-sm" variant="danger-ghost" aria-label="Hapus" onClick={() => hapus(r)}><Trash2 /></Button></div>) }] : []),
  ];
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <SearchInput value={q} onChange={setQ} placeholder="Kode / kegiatan / unit" className="w-full sm:w-72" />
          <Field label="Status" className="w-40"><Select value={status} onChange={(e) => setStatus(e.target.value)} placeholder="Semua" options={Object.entries(STATUS_ROPA).map(([value, v]) => ({ value, label: v.label }))} /></Field>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" icon={<Printer />} onClick={() => window.open("/cetak/ropa", "_blank", "noopener")}>Cetak register</Button>
            {kelola && <Button icon={<Plus />} onClick={() => setForm("baru")}>Tambah kegiatan</Button>}
          </div>
        </div>
      </Card>
      <Card padded={false}>
        <DataTable columns={cols} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? String(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<BookLock />} title="Belum ada catatan kegiatan pemrosesan" />} />
      </Card>
      {form !== null && <RopaForm id={form} onClose={() => setForm(null)} />}
    </div>
  );
}
