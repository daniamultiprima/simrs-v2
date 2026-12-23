"use client";

/**
 * KONTRAK MCU — harga paket MCU khusus per perusahaan klien & masa berlakunya.
 * Saat peserta didaftarkan, kontrak yang berlaku pada tanggal MCU dipakai
 * sebagai harga tagihan ke perusahaan (penjamin).
 */
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Handshake, Pencil, Plus, Trash2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggal, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/feedback";
import { UangInput } from "@/components/ui/standar-input";
import { SearchInput } from "@/components/ui/search-input";
import { useConfirm } from "@/components/ui/confirm";
import { useKontrakList, useMcuAction, type Kontrak } from "./api";

type Form = { id?: number; penjamin_id: number | null; penjamin_label?: string; paket_id: number | null; paket_label?: string; harga: number | ""; berlaku_mulai: string; berlaku_sampai: string; catatan: string; aktif: boolean };
const KOSONG = (): Form => ({ penjamin_id: null, paket_id: null, harga: "", berlaku_mulai: toInputDate(), berlaku_sampai: "", catatan: "", aktif: true });

/** Kontrak berlaku hari ini? */
function berlaku(k: Kontrak) {
  const hari = toInputDate();
  return Boolean(k.aktif) && k.berlaku_mulai.slice(0, 10) <= hari && (!k.berlaku_sampai || k.berlaku_sampai.slice(0, 10) >= hari);
}

export function KontrakMcuPage() {
  const { can } = useAuth();
  const boleh = can("mcu.kelola");
  const confirm = useConfirm();
  const action = useMcuAction();
  const [s, setS] = useUrlState({ q: "", page: "1" });
  const { data, isLoading, error, refetch } = useKontrakList({ q: s.q, page: Number(s.page), limit: 20 });
  const [form, setForm] = useState<Form | null>(null);

  const simpan = async () => {
    if (!form) return;
    if (!form.penjamin_id || !form.paket_id || form.harga === "" || !form.berlaku_mulai) return toast.error("Perusahaan, paket, harga & tanggal mulai wajib diisi");
    if (form.berlaku_sampai && form.berlaku_sampai < form.berlaku_mulai) return toast.error("Tanggal akhir sebelum tanggal mulai");
    const body = { penjamin_id: form.penjamin_id, paket_id: form.paket_id, harga: form.harga,berlaku_mulai: form.berlaku_mulai, berlaku_sampai: form.berlaku_sampai || null, catatan: form.catatan || null, aktif: form.aktif };
    try {
      await action.mutateAsync(form.id ? { method: "patch", path: `/mcu/kontrak/${form.id}`, body } : { path: "/mcu/kontrak", body });
      toast.success("Kontrak tersimpan");
      setForm(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const hapus = async (k: Kontrak) => {
    if (!(await confirm({ title: `Hapus kontrak ${k.penjamin_nama}?`, description: `${k.paket_nama} · ${rupiah(k.harga)}. Kontrak yang sudah dipakai peserta sebaiknya dinonaktifkan.`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await action.mutateAsync({ method: "delete", path: `/mcu/kontrak/${k.id}` });
      toast.success("Kontrak dihapus");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const columns: Column<Kontrak>[] = [
    { key: "perusahaan", header: "Perusahaan", cell: (r) => <b>{r.penjamin_nama}</b> },
    { key: "paket", header: "Paket", cell: (r) => <div><p>{r.paket_nama}</p><p className="font-mono text-xs text-muted">{r.paket_kode}</p></div> },
    { key: "harga", header: "Harga", align: "right", cell: (r) => <span className="tabular font-semibold">{rupiah(r.harga)}</span> },
    { key: "berlaku", header: "Berlaku", cell: (r) => `${tanggal(r.berlaku_mulai)} – ${r.berlaku_sampai ? tanggal(r.berlaku_sampai) : "seterusnya"}` },
    { key: "status", header: "Status", cell: (r) => (berlaku(r) ? <Badge tone="success" dot>Berlaku</Badge> : r.aktif ? <Badge tone="warning">Di luar periode</Badge> : <Badge>Nonaktif</Badge>) },
    ...(boleh
      ? [
          {
            key: "aksi",
            header: "",
            className: "w-24",
            cell: (r: Kontrak) => (
              <div className="flex justify-end gap-1">
                <Button size="icon" variant="ghost" aria-label="Ubah kontrak" onClick={() => setForm({ id: r.id, penjamin_id: r.penjamin_id, penjamin_label: r.penjamin_nama, paket_id: r.paket_id, paket_label: r.paket_nama, harga: Number(r.harga),berlaku_mulai: r.berlaku_mulai.slice(0, 10), berlaku_sampai: r.berlaku_sampai?.slice(0, 10) ?? "", catatan: r.catatan ?? "", aktif: Boolean(r.aktif) })}>
                  <Pencil />
                </Button>
                <Button size="icon" variant="danger-ghost" aria-label="Hapus kontrak" onClick={() => hapus(r)}>
                  <Trash2 />
                </Button>
              </div>
            ),
          } satisfies Column<Kontrak>,
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Kontrak MCU Perusahaan"
        description="Harga paket MCU khusus per perusahaan klien beserta masa berlakunya."
        breadcrumb={
          <Link href="/mcu" className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft className="size-3.5" /> Medical Check Up
          </Link>
        }
        actions={
          boleh && (
            <Button icon={<Plus />} onClick={() => setForm(KOSONG())}>
              Kontrak Baru
            </Button>
          )
        }
      />
      <Card padded={false}>
        <div className="border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="Cari perusahaan / paket" className="w-full sm:w-80" />
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<Handshake />} title="Belum ada kontrak" description="Tanpa kontrak, peserta ditagih sesuai harga paket standar." />} />
        <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border p-4" />
      </Card>
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.id ? "Ubah Kontrak" : "Kontrak Baru"}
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
          <FormGrid cols={2}>
            <Field label="Perusahaan / penjamin" required className="sm:col-span-2">
              <Combobox<number> endpoint="/master/penjamin/options" value={form.penjamin_id} initialLabel={form.penjamin_label} onChange={(v) => setForm({ ...form, penjamin_id: v })} />
            </Field>
            <Field label="Paket MCU" required className="sm:col-span-2">
              <Combobox<number> endpoint="/paket/options" params={{ jenis: "MCU" }} value={form.paket_id} initialLabel={form.paket_label} onChange={(v) => setForm({ ...form, paket_id: v })} />
            </Field>
            <Field label="Harga kontrak (Rp)" required>
              {/* Dulu <input type="number">: "1.500.000" ditolak/terbaca 1,5 oleh Chromium. */}
              <UangInput value={form.harga} onChange={(v) => setForm({ ...form, harga: v })} />
            </Field>
            <Field label="Status">
              <div className="flex h-10 items-center">
                <Switch checked={form.aktif} onChange={(v) => setForm({ ...form, aktif: v })} label={form.aktif ? "Aktif" : "Nonaktif"} />
              </div>
            </Field>
            <Field label="Berlaku mulai" required>
              <Input type="date" value={form.berlaku_mulai} onChange={(e) => setForm({ ...form, berlaku_mulai: e.target.value })} />
            </Field>
            <Field label="Berlaku sampai" hint="Kosong = tanpa batas">
              <Input type="date" value={form.berlaku_sampai} min={form.berlaku_mulai} onChange={(e) => setForm({ ...form, berlaku_sampai: e.target.value })} />
            </Field>
            <Field label="Catatan" className="sm:col-span-2">
              <Input value={form.catatan} onChange={(e) => setForm({ ...form, catatan: e.target.value })} maxLength={255} placeholder="mis. No. PKS 012/RS/2026" />
            </Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}
