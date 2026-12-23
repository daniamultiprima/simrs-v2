"use client";

/**
 * MASTER TPA — daftar TPA, slot koneksi host-to-host (Konsol Integrasi TPA_1..TPA_6) atau pencatatan
 * manual, metode status (webhook/polling), ambang peringatan tambahan GL, dan pemetaan penjamin (kode payor).
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Combobox } from "@/components/ui/combobox";
import { Alert } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useMitra, useMitraList, useSlot, useTpaAction, type Mitra } from "./api";

type FormMitra = { kode: string; nama: string; slot_integrasi: string; metode_status: Mitra["metode_status"]; interval_polling_menit: number | ""; ambang_tambahan_persen: number | ""; wajib_gl_ri: boolean; kontak: string; catatan: string; aktif: boolean };
const KOSONG: FormMitra = { kode: "", nama: "", slot_integrasi: "", metode_status: "KEDUANYA", interval_polling_menit: 15, ambang_tambahan_persen: 80, wajib_gl_ri: true, kontak: "", catatan: "", aktif: true };
const METODE = [
  { value: "KEDUANYA", label: "Webhook + polling" },
  { value: "WEBHOOK", label: "Webhook saja" },
  { value: "POLLING", label: "Polling saja" },
];

export function MasterTpa() {
  const { can } = useAuth();
  const kelola = can("tpa.kelola");
  const list = useMitraList();
  const [edit, setEdit] = useState<Mitra | "baru" | null>(null);
  const [detail, setDetail] = useState<number | null>(null);
  const cols: Column<Mitra>[] = [
    { key: "kode", header: "Kode", cell: (m) => <span className="font-mono text-xs">{m.kode}</span> },
    { key: "nama", header: "TPA", cell: (m) => <span className="font-semibold">{m.nama}</span> },
    {
      key: "koneksi",
      header: "Koneksi",
      cell: (m) =>
        m.slot_integrasi ? (
          <Badge tone={m.integrasi_aktif ? "success" : "warning"}>
            {m.slot_integrasi} · {m.integrasi_aktif ? `aktif (${m.integrasi_mode})` : "belum aktif"}
          </Badge>
        ) : (
          <Badge tone="neutral">Manual</Badge>
        ),
    },
    { key: "metode", header: "Status", hideOnMobile: true, cell: (m) => METODE.find((x) => x.value === m.metode_status)?.label },
    { key: "ambang", header: "Ambang top-up", align: "right", hideOnMobile: true, cell: (m) => `${m.ambang_tambahan_persen}%` },
    { key: "pj", header: "Penjamin", align: "right", cell: (m) => m.jumlah_penjamin ?? 0 },
    { key: "aktif", header: "", cell: (m) => (m.aktif ? null : <Badge tone="neutral">Nonaktif</Badge>) },
  ];
  return (
    <Card>
      <CardHeader
        title="Master TPA"
        description={
          <>
            Koneksi host-to-host diisi Super Admin di <Link href="/sistem" className="text-primary-600 hover:underline">Konsol Sistem → Integrasi</Link> (slot TPA_1–TPA_6). TPA tanpa slot dicatat manual.
          </>
        }
        actions={kelola && <Button icon={<Plus />} onClick={() => setEdit("baru")}>TPA baru</Button>}
      />
      <DataTable columns={cols} rows={list.data} rowKey={(m) => m.id} loading={list.isLoading} error={list.error ? "Gagal memuat master TPA" : null} onRetry={() => list.refetch()} onRowClick={(m) => setDetail(m.id)} empty="Belum ada TPA" />
      {edit && <FormMitraModal awal={edit === "baru" ? null : edit} onClose={() => setEdit(null)} />}
      {detail && <DetailMitra id={detail} onClose={() => setDetail(null)} onEdit={(m) => { setDetail(null); setEdit(m); }} />}
    </Card>
  );
}

function FormMitraModal({ awal, onClose }: { awal: Mitra | null; onClose: () => void }) {
  const [f, setF] = useState<FormMitra>(
    awal
      ? { kode: awal.kode, nama: awal.nama, slot_integrasi: awal.slot_integrasi ?? "", metode_status: awal.metode_status, interval_polling_menit: awal.interval_polling_menit, ambang_tambahan_persen: awal.ambang_tambahan_persen, wajib_gl_ri: Boolean(awal.wajib_gl_ri), kontak: awal.kontak ?? "", catatan: awal.catatan ?? "", aktif: Boolean(awal.aktif) }
      : KOSONG,
  );
  const [galat, setGalat] = useState<Record<string, string>>({});
  const slot = useSlot();
  const action = useTpaAction();
  const simpan = async () => {
    const g: Record<string, string> = {};
    if (!/^[A-Za-z0-9_-]{2,20}$/.test(f.kode.trim())) g.kode = "Kode 2–20 huruf/angka/-/_";
    if (!f.nama.trim()) g.nama = "Nama wajib diisi";
    if (f.interval_polling_menit === "" || f.interval_polling_menit < 1 || f.interval_polling_menit > 1440) g.interval_polling_menit = "1–1440 menit";
    if (f.ambang_tambahan_persen === "" || f.ambang_tambahan_persen < 50 || f.ambang_tambahan_persen > 100) g.ambang_tambahan_persen = "50–100%";
    setGalat(g);
    if (Object.keys(g).length) return;
    const body = { ...f, kode: f.kode.trim().toUpperCase(), slot_integrasi: f.slot_integrasi || null, kontak: f.kontak || null, catatan: f.catatan || null };
    try {
      await action.mutateAsync(awal ? { method: "PATCH", path: `/tpa/mitra/${awal.id}`, body } : { path: "/tpa/mitra", body });
      toast.success("TPA disimpan");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setGalat });
    }
  };
  return (
    <Modal
      onSubmit={simpan}
      open
      onOpenChange={(o) => !o && onClose()}
      title={awal ? `Ubah TPA ${awal.nama}` : "TPA baru"}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={action.isPending}>Simpan</Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <Field label="Kode" required error={galat.kode}>
          <Input value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value.toUpperCase() })} maxLength={20} invalid={Boolean(galat.kode)} />
        </Field>
        <Field label="Nama TPA" required error={galat.nama}>
          <Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} maxLength={120} invalid={Boolean(galat.nama)} />
        </Field>
        <Field label="Slot koneksi host-to-host" error={galat.slot_integrasi} hint="Kosong = pencatatan manual (portal / email TPA)">
          <Select
            value={f.slot_integrasi}
            onChange={(e) => setF({ ...f, slot_integrasi: e.target.value })}
            placeholder="— Manual —"
            options={(slot.data ?? []).map((s) => ({
              value: s.slot,
              label: `${s.slot}${s.aktif ? " (aktif)" : " (belum aktif)"}${s.dipakai && s.dipakai.id !== awal?.id ? ` — dipakai ${s.dipakai.nama}` : ""}`,
            }))}
          />
        </Field>
        <Field label="Penerimaan keputusan">
          <Select value={f.metode_status} onChange={(e) => setF({ ...f, metode_status: e.target.value as Mitra["metode_status"] })} options={METODE} />
        </Field>
        <Field label="Interval polling" required error={galat.interval_polling_menit}>
          <AngkaInput value={f.interval_polling_menit} onChange={(v) => setF({ ...f, interval_polling_menit: v === "" ? "" : Math.round(v) })} trailing="menit" invalid={Boolean(galat.interval_polling_menit)} />
        </Field>
        <Field label="Ambang peringatan tambahan GL" required error={galat.ambang_tambahan_persen} hint="Tanggungan berjalan ≥ ambang × nilai GL → saran top-up">
          <AngkaInput value={f.ambang_tambahan_persen} onChange={(v) => setF({ ...f, ambang_tambahan_persen: v === "" ? "" : Math.round(v) })} trailing="%" invalid={Boolean(galat.ambang_tambahan_persen)} />
        </Field>
        <Field label="Kontak TPA" className="sm:col-span-2">
          <Input value={f.kontak} onChange={(e) => setF({ ...f, kontak: e.target.value })} maxLength={255} placeholder="Telepon / email case manager TPA" />
        </Field>
        <Field label="Catatan" className="sm:col-span-2">
          <Textarea rows={2} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} maxLength={500} />
        </Field>
        <Checkbox label="Rawat inap wajib GL awal sebelum LOG final" checked={f.wajib_gl_ri} onChange={(e) => setF({ ...f, wajib_gl_ri: e.target.checked })} />
        <Checkbox label="Aktif" checked={f.aktif} onChange={(e) => setF({ ...f, aktif: e.target.checked })} />
      </FormGrid>
    </Modal>
  );
}

function DetailMitra({ id, onClose, onEdit }: { id: number; onClose: () => void; onEdit: (m: Mitra) => void }) {
  const { can } = useAuth();
  const kelola = can("tpa.kelola");
  const { data: m } = useMitra(id);
  const action = useTpaAction();
  const confirm = useConfirm();
  const [pj, setPj] = useState<number | null>(null);
  const [payor, setPayor] = useState("");
  const [provider, setProvider] = useState("");
  const [galat, setGalat] = useState<Record<string, string>>({});
  const tambah = async () => {
    const g: Record<string, string> = {};
    if (!pj) g.penjamin_id = "Pilih penjamin";
    if (!payor.trim()) g.kode_payor = "Kode payor wajib diisi";
    setGalat(g);
    if (Object.keys(g).length) return;
    try {
      await action.mutateAsync({ method: "PUT", path: `/tpa/mitra/${id}/penjamin`, body: { penjamin_id: pj, kode_payor: payor.trim(), kode_provider: provider.trim() || null } });
      toast.success("Pemetaan disimpan");
      setPj(null);
      setPayor("");
      setProvider("");
    } catch (e) {
      toastGagal(e, { setFields: setGalat });
    }
  };
  const hapusPemetaan = async (pid: number, nama: string) => {
    if (!(await confirm({ title: `Hapus pemetaan ${nama}?`, tone: "danger" }))) return;
    try {
      await action.mutateAsync({ method: "DELETE", path: `/tpa/mitra/${id}/penjamin/${pid}` });
    } catch (e) {
      toastGagal(e);
    }
  };
  const hapusMitra = async () => {
    if (!m || !(await confirm({ title: `Hapus TPA ${m.nama}?`, description: "Hanya bisa bila tidak ada kasus berjalan. Slot koneksi dilepas.", tone: "danger" }))) return;
    try {
      await action.mutateAsync({ method: "DELETE", path: `/tpa/mitra/${id}` });
      toast.success("TPA dihapus");
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={m ? m.nama : "TPA"}
      size="lg"
      footer={
        <>
          {kelola && m && <Button variant="danger-ghost" icon={<Trash2 />} onClick={hapusMitra}>Hapus</Button>}
          <span className="flex-1" />
          {kelola && m && <Button variant="outline" icon={<Pencil />} onClick={() => onEdit(m)}>Ubah</Button>}
          <Button variant="ghost" onClick={onClose}>Tutup</Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">Penjamin (asuransi/perusahaan) yang klaimnya dikelola TPA ini, beserta kode payor di sistem TPA.</p>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {(m?.penjamin ?? []).length === 0 && <li className="p-3 text-sm text-muted">Belum ada penjamin dipetakan.</li>}
          {(m?.penjamin ?? []).map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
              <span className="min-w-0 flex-1 font-semibold">{p.penjamin_nama}</span>
              <Badge tone="info">payor {p.kode_payor}</Badge>
              {p.kode_provider && <Badge tone="neutral">provider {p.kode_provider}</Badge>}
              {kelola && <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={() => hapusPemetaan(p.id, p.penjamin_nama)} aria-label="Hapus pemetaan" />}
            </li>
          ))}
        </ul>
        {kelola && (
          <>
            <Alert tone="info">Satu penjamin hanya dapat dipetakan ke satu TPA.</Alert>
            <FormGrid cols={3}>
              <Field label="Penjamin" required error={galat.penjamin_id}>
                <Combobox<number> endpoint="/master/penjamin/options" params={{ jenis: ["ASURANSI", "PERUSAHAAN", "JAMINAN_LAIN"] }} value={pj} onChange={setPj} placeholder="Pilih penjamin" invalid={Boolean(galat.penjamin_id)} />
              </Field>
              <Field label="Kode payor di TPA" required error={galat.kode_payor}>
                <Input value={payor} onChange={(e) => setPayor(e.target.value)} maxLength={40} invalid={Boolean(galat.kode_payor)} />
              </Field>
              <Field label="Kode provider RS" error={galat.kode_provider} hint="Kosong = bawaan slot">
                <Input value={provider} onChange={(e) => setProvider(e.target.value)} maxLength={40} />
              </Field>
            </FormGrid>
            <Button icon={<Plus />} loading={action.isPending} onClick={tambah}>Simpan pemetaan</Button>
          </>
        )}
      </div>
    </Modal>
  );
}
