"use client";

/**
 * REGISTER PROSESOR PIHAK KETIGA & PKS (kriteria kredensialing FKRTL 2026: PKS PDP pihak ketiga).
 * Dokumen PKS diunggah sebagai lampiran entitas `pdp_prosesor`. Tertaut ke Konsol Integrasi (kode integrasi).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Handshake, Paperclip, Pencil, Plus, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { TanggalInput, TeleponInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { LABEL_JENIS_PROSESOR, useOpsiPdp, useProsesorList, usePdpAction, type Prosesor } from "./api";

const STATUS = { AKTIF: { label: "Aktif", tone: "success" as const }, BERAKHIR: { label: "Berakhir", tone: "neutral" as const }, DIHENTIKAN: { label: "Dihentikan", tone: "danger" as const } };
type Form = Omit<Prosesor, "id" | "sisa_hari" | "jumlah_ropa" | "jumlah_dokumen" | "kategori_data" | "klausul_pdp" | "klausul_notifikasi_insiden" | "klausul_audit"> & {
  kategori_data: string; klausul_pdp: boolean; klausul_notifikasi_insiden: boolean; klausul_audit: boolean;
};
const kosong: Form = {
  nama: "", jenis: "", layanan: "", kode_integrasi: "", kategori_data: "", lokasi_data: "DALAM_NEGERI", negara: "", no_pks: "", tanggal_pks: "", berlaku_sampai: "",
  klausul_pdp: false, klausul_notifikasi_insiden: false, klausul_audit: false, kontak_nama: "", kontak_email: "", kontak_telepon: "", status: "AKTIF", catatan: "",
};

function ProsesorForm({ awal, onClose }: { awal: Prosesor | null; onClose: () => void }) {
  const { data: opsi } = useOpsiPdp();
  const act = usePdpAction();
  const [f, setF] = useState<Form>(
    awal
      ? ({ ...kosong, ...Object.fromEntries(Object.entries(awal).map(([k, v]) => [k, v ?? ""])), kategori_data: (awal.kategori_data ?? []).join("\n"), klausul_pdp: Boolean(awal.klausul_pdp), klausul_notifikasi_insiden: Boolean(awal.klausul_notifikasi_insiden), klausul_audit: Boolean(awal.klausul_audit) } as Form)
      : kosong,
  );
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const simpan = async () => {
    setErr({});
    const { nama, jenis, layanan, kode_integrasi, lokasi_data, negara, no_pks, tanggal_pks, berlaku_sampai, klausul_pdp, klausul_notifikasi_insiden, klausul_audit, kontak_nama, kontak_email, kontak_telepon, status, catatan } = f;
    const body = { nama, jenis, layanan, kode_integrasi, lokasi_data, negara, no_pks, tanggal_pks, berlaku_sampai, klausul_pdp, klausul_notifikasi_insiden, klausul_audit, kontak_nama, kontak_email, kontak_telepon, status, catatan, kategori_data: f.kategori_data.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean) };
    try {
      await act.mutateAsync(awal ? { method: "patch", path: `/pelindungan-data/prosesor/${awal.id}`, body } : { path: "/pelindungan-data/prosesor", body });
      toast.success("Prosesor disimpan");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={awal ? `Ubah ${awal.nama}` : "Tambah prosesor pihak ketiga"} onSubmit={simpan} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={act.isPending}>Simpan</Button></>}>
      <FormGrid>
        <Field label="Nama badan / vendor" required error={err.nama}><Input value={f.nama} onChange={(e) => set({ nama: e.target.value })} /></Field>
        <Field label="Jenis" required error={err.jenis}><Select value={f.jenis} placeholder="Pilih…" onChange={(e) => set({ jenis: e.target.value })} options={Object.entries(LABEL_JENIS_PROSESOR).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="Layanan / pemrosesan atas nama RS" required error={err.layanan} className="sm:col-span-2"><Input value={f.layanan} onChange={(e) => set({ layanan: e.target.value })} /></Field>
        <Field label="Tertaut Konsol Integrasi" error={err.kode_integrasi}><Select value={f.kode_integrasi ?? ""} placeholder="— tidak —" onChange={(e) => set({ kode_integrasi: e.target.value })} options={(opsi?.integrasi ?? []).map((i) => ({ value: i.kode, label: `${i.nama}${i.aktif ? "" : " (nonaktif)"}` }))} /></Field>
        <Field label="Kategori data diproses" hint="Satu per baris" error={err.kategori_data}><Textarea rows={2} value={f.kategori_data} onChange={(e) => set({ kategori_data: e.target.value })} /></Field>
        <Field label="Lokasi data" error={err.lokasi_data}><Select value={f.lokasi_data} onChange={(e) => set({ lokasi_data: e.target.value })} options={[{ value: "DALAM_NEGERI", label: "Dalam negeri" }, { value: "LUAR_NEGERI", label: "Luar negeri" }, { value: "CAMPURAN", label: "Campuran" }]} /></Field>
        <Field label="Negara" required={f.lokasi_data !== "DALAM_NEGERI"} error={err.negara}><Input value={f.negara ?? ""} disabled={f.lokasi_data === "DALAM_NEGERI"} onChange={(e) => set({ negara: e.target.value })} /></Field>
        <Field label="No. PKS" error={err.no_pks}><Input value={f.no_pks ?? ""} onChange={(e) => set({ no_pks: e.target.value })} /></Field>
        <Field label="Status" error={err.status}><Select value={f.status} onChange={(e) => set({ status: e.target.value as Form["status"] })} options={Object.entries(STATUS).map(([value, v]) => ({ value, label: v.label }))} /></Field>
        <Field label="Tanggal PKS" error={err.tanggal_pks}><TanggalInput value={f.tanggal_pks ?? ""} onChange={(v) => set({ tanggal_pks: v })} /></Field>
        <Field label="Berlaku sampai" error={err.berlaku_sampai}><TanggalInput value={f.berlaku_sampai ?? ""} onChange={(v) => set({ berlaku_sampai: v })} /></Field>
        <div className="space-y-2 sm:col-span-2">
          <Checkbox checked={f.klausul_pdp} onChange={(e) => set({ klausul_pdp: e.target.checked })} label="PKS memuat kewajiban pelindungan data pribadi prosesor" />
          <Checkbox checked={f.klausul_notifikasi_insiden} onChange={(e) => set({ klausul_notifikasi_insiden: e.target.checked })} label="Kewajiban memberi tahu RS bila terjadi insiden data" />
          <Checkbox checked={f.klausul_audit} onChange={(e) => set({ klausul_audit: e.target.checked })} label="Hak audit RS atas prosesor" />
        </div>
        <Field label="Kontak (nama)" error={err.kontak_nama}><Input value={f.kontak_nama ?? ""} onChange={(e) => set({ kontak_nama: e.target.value })} /></Field>
        <Field label="Kontak email" error={err.kontak_email}><Input type="email" value={f.kontak_email ?? ""} onChange={(e) => set({ kontak_email: e.target.value })} /></Field>
        <Field label="Kontak telepon" error={err.kontak_telepon}><TeleponInput value={f.kontak_telepon ?? ""} onChange={(v) => set({ kontak_telepon: v })} /></Field>
        <Field label="Catatan" error={err.catatan}><Input value={f.catatan ?? ""} onChange={(e) => set({ catatan: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

export function ProsesorTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data, isLoading, error, refetch } = useProsesorList();
  const act = usePdpAction();
  const [form, setForm] = useState<Prosesor | "baru" | null>(null);
  const [dok, setDok] = useState<Prosesor | null>(null);
  const kelola = can("pdp.kelola");
  const hapus = async (p: Prosesor) => {
    if (!(await confirm({ title: `Hapus ${p.nama}?`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await act.mutateAsync({ method: "delete", path: `/pelindungan-data/prosesor/${p.id}` });
      toast.success("Prosesor dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };
  const cols: Column<Prosesor>[] = [
    { key: "nama", header: "Prosesor", cell: (p) => (<div><p className="font-semibold">{p.nama}</p><p className="text-xs text-muted">{LABEL_JENIS_PROSESOR[p.jenis] ?? p.jenis} · {p.layanan}</p></div>) },
    { key: "pks", header: "PKS", cell: (p) => (<div className="text-xs"><p>{p.no_pks ?? "-"}</p><p className="text-muted">s.d. {tanggal(p.berlaku_sampai)}</p></div>) },
    { key: "klausul", header: "Klausul", cell: (p) => (<div className="flex flex-wrap gap-1">{p.klausul_pdp ? <Badge tone="success">PDP</Badge> : <Badge tone="danger">Tanpa klausul PDP</Badge>}{p.klausul_notifikasi_insiden ? <Badge tone="info">Notif insiden</Badge> : null}{p.klausul_audit ? <Badge tone="info">Audit</Badge> : null}</div>), hideOnMobile: true },
    { key: "berlaku", header: "Masa berlaku", cell: (p) => (p.sisa_hari === null ? <span className="text-xs text-muted">-</span> : p.sisa_hari < 0 ? <Badge tone="danger">Kedaluwarsa</Badge> : p.sisa_hari <= 60 ? <Badge tone="warning">{p.sisa_hari} hari lagi</Badge> : <Badge tone="success">Berlaku</Badge>) },
    { key: "lokasi", header: "Lokasi data", cell: (p) => <span className="text-xs">{p.lokasi_data === "DALAM_NEGERI" ? "Dalam negeri" : `${p.lokasi_data === "LUAR_NEGERI" ? "Luar negeri" : "Campuran"} · ${p.negara ?? ""}`}</span>, hideOnMobile: true },
    { key: "status", header: "Status", cell: (p) => <StatusBadge status={p.status} map={STATUS} /> },
    { key: "aksi", header: "", align: "right", cell: (p) => (<div className="flex justify-end gap-1"><Button size="xs" variant="outline" icon={<Paperclip />} onClick={() => setDok(p)}>{p.jumlah_dokumen}</Button>{kelola && (<><Button size="icon-sm" variant="ghost" aria-label="Ubah" onClick={() => setForm(p)}><Pencil /></Button><Button size="icon-sm" variant="danger-ghost" aria-label="Hapus" onClick={() => hapus(p)}><Trash2 /></Button></>)}</div>) },
  ];
  return (
    <div className="space-y-4">
      {kelola && (<div className="flex justify-end"><Button icon={<Plus />} onClick={() => setForm("baru")}>Tambah prosesor</Button></div>)}
      <Card padded={false}>
        <DataTable columns={cols} rows={data?.data} rowKey={(p) => p.id} loading={isLoading} error={error ? String(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<Handshake />} title="Belum ada prosesor pihak ketiga" description="Daftarkan vendor SIMRS, gateway WA, payment gateway, cloud, lab rujukan, dsb." />} />
      </Card>
      {form !== null && <ProsesorForm awal={form === "baru" ? null : form} onClose={() => setForm(null)} />}
      <Drawer open={Boolean(dok)} onOpenChange={(o) => !o && setDok(null)} title={`Dokumen PKS — ${dok?.nama ?? ""}`}>
        {dok && <LampiranPanel entitas="pdp_prosesor" entitasId={dok.id} title="Dokumen PKS & addendum" canUpload={kelola} accept="application/pdf,image/*" jenisOptions={["PKS", "Addendum", "Pernyataan kepatuhan PDP", "Laporan audit prosesor", "Lainnya"]} />}
      </Drawer>
    </div>
  );
}
