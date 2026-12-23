"use client";

/**
 * PENGATURAN PAKET LAYANAN — bundle pemeriksaan/tindakan (mis. "Lab Rutin",
 * "MCU Dasar", "Paket Persalinan Normal").
 *  - PER_ITEM : tiap layanan ditagih dengan tarif masing-masing (paket = shortcut order)
 *  - PAKET    : satu baris tagihan dengan harga paket; item dicatat bertarif 0
 */
import { useState } from "react";
import { useSyncedState } from "@/features/penunjang/use-synced-state";
import { toast } from "sonner";
import { Package, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah } from "@/lib/format";
import type { Option } from "@/lib/types";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea, Radio, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_MODE, usePaket, usePaketAction, usePaketList, type JenisPaket, type ModeTagih, type Paket } from "./api";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";

type ItemForm = { layanan_id: number; nama: string; kategori?: string; tarif: number; qty: number | "" };
const qtySalah = (q: number | "") => !(Number.isInteger(q) && Number(q) >= 1 && Number(q) <= 100);
type FormState = { kode: string; nama: string; jenis: JenisPaket; mode_tagih: ModeTagih; harga_paket: string; deskripsi: string; aktif: boolean; items: ItemForm[] };
const KATEGORI_PENUNJANG = new Set(["LAB", "RADIOLOGI", "PA", "MIKRO", "ENDOSKOPI"]);
const KOSONG: FormState = { kode: "", nama: "", jenis: "UMUM", mode_tagih: "PER_ITEM", harga_paket: "", deskripsi: "", aktif: true, items: [] };

function PaketEditor({ id, open, onOpenChange }: { id: number | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const action = usePaketAction();
  const { data, isLoading } = usePaket(open ? id : null);
  // Sumber form: tertutup → null; paket baru → "baru"; ubah → data detail (setelah termuat).
  const sumber = !open ? null : id ? (data ?? "memuat") : "baru";
  const [errors, setErrors] = useSyncedState<Record<string, string>>(sumber, () => ({}));
  const [f, setF] = useSyncedState<FormState>(sumber, () =>
    !id || !data
      ? KOSONG
      : {
        kode: data.kode,
        nama: data.nama,
        jenis: data.jenis,
        mode_tagih: data.mode_tagih,
        harga_paket: data.harga_paket == null ? "" : String(Number(data.harga_paket)),
        deskripsi: data.deskripsi ?? "",
        aktif: Boolean(data.aktif),
        items: (data.items ?? []).map((i) => ({ layanan_id: i.layanan_id, nama: `${i.kode} — ${i.nama}`, kategori: i.kategori, tarif: Number(i.tarif ?? 0), qty: Number(i.qty) })),
        },
  );

  const total = f.items.reduce((a, i) => a + i.tarif * Number(i.qty || 0), 0);
  const tambah = (v: number | null, o: Option<number> | null) => {
    if (!v || !o) return;
    if (f.items.some((i) => i.layanan_id === v)) return toast.info("Layanan sudah ada di paket");
    setF((s) => ({ ...s, items: [...s.items, { layanan_id: v, nama: o.label, kategori: String(o.kategori ?? ""), tarif: Number(o.tarif ?? 0), qty: 1 }] }));
  };

  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!id && !/^[A-Za-z0-9._-]{2,30}$/.test(f.kode)) e.kode = "Kode 2–30 karakter: huruf, angka, titik, strip";
    if (!f.nama.trim()) e.nama = "Nama wajib diisi";
    if (!f.items.length) e.items = "Paket minimal berisi satu layanan";
    else if (f.items.some((i) => qtySalah(i.qty))) e.items = "Qty tiap layanan harus bilangan bulat 1–100";
    if (f.mode_tagih === "PAKET" && f.harga_paket === "") e.harga_paket = "Harga paket wajib diisi";
    setErrors(e);
    if (Object.keys(e).length) return;
    const body = {
      nama: f.nama.trim(),
      jenis: f.jenis,
      mode_tagih: f.mode_tagih,
      harga_paket: f.harga_paket === "" ? null : Number(f.harga_paket),
      deskripsi: f.deskripsi || null,
      aktif: f.aktif,
      items: f.items.map((i) => ({ layanan_id: i.layanan_id, qty: Number(i.qty) })),
    };
    try {
      if (id) await action.mutateAsync({ method: "patch", path: `/paket/${id}`, body });
      else await action.mutateAsync({ path: "/paket", body: { ...body, kode: f.kode } });
      toast.success(id ? "Paket diperbarui" : "Paket dibuat");
      onOpenChange(false);
    } catch (err) {
      toastGagal(err, { setFields: setErrors });
    }
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      width="max-w-3xl"
      dismissable={false}
      title={id ? `Ubah Paket ${data?.kode ?? ""}` : "Paket Baru"}
      description="Susun layanan dalam paket & tentukan cara penagihannya."
      onSubmit={simpan}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" icon={<Save />} loading={action.isPending}>
            Simpan
          </Button>
        </div>
      }
    >
      {id && isLoading ? (
        <Spinner />
      ) : (
        <div className="space-y-6">
          <FormGrid cols={3}>
            <Field label="Kode" required error={errors.kode} hint={id ? "Kode tidak dapat diubah" : undefined}>
              <Input value={f.kode} disabled={Boolean(id)} onChange={(e) => setF({ ...f, kode: e.target.value.toUpperCase() })} maxLength={30} placeholder="mis. LAB-RUTIN" invalid={!!errors.kode} />
            </Field>
            <Field label="Nama paket" required error={errors.nama} className="sm:col-span-2">
              <Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} maxLength={150} invalid={!!errors.nama} />
            </Field>
            <Field label="Jenis">
              <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as JenisPaket })} options={[{ value: "UMUM", label: "Umum" }, { value: "MCU", label: "Medical Check Up" }]} />
            </Field>
            <Field label="Status" className="sm:col-span-2">
              <div className="flex h-10 items-center">
                <Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label={f.aktif ? "Aktif — bisa dipilih saat order" : "Nonaktif"} />
              </div>
            </Field>
          </FormGrid>

          <Field label="Cara penagihan">
            <div className="grid gap-3 sm:grid-cols-2">
              {(["PER_ITEM", "PAKET"] as const).map((m) => (
                <label key={m} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 ${f.mode_tagih === m ? "border-primary-600 bg-primary-soft" : "border-border-strong"}`}>
                  <Radio name="mode" checked={f.mode_tagih === m} onChange={() => setF({ ...f, mode_tagih: m })} />
                  <span>
                    <span className="block text-sm font-semibold">{LABEL_MODE[m]}</span>
                    <span className="text-xs text-muted">{m === "PER_ITEM" ? "Tiap layanan masuk tagihan dengan tarif kelas pasien." : "Satu baris tagihan seharga paket; layanan dicatat tanpa tarif."}</span>
                  </span>
                </label>
              ))}
            </div>
          </Field>
          {f.mode_tagih === "PAKET" && (
            <Field label="Harga paket (Rp)" required error={errors.harga_paket} hint={`Total tarif item saat ini ${rupiah(total)}`} className="max-w-xs">
              <UangInput value={f.harga_paket} onChange={(v) => setF({ ...f, harga_paket: v === "" ? "" : String(v) })} invalid={!!errors.harga_paket} />
            </Field>
          )}

          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="font-bold">Isi paket</h3>
                <p className="text-xs text-muted">Pemeriksaan lab/radiologi/PA/mikro/endoskopi menjadi order ke unitnya; layanan lain menjadi tindakan.</p>
              </div>
              <Combobox<number> className="w-full sm:w-80" endpoint="/master/layanan/options" value={null} onChange={tambah} placeholder="+ Tambah layanan..." clearable={false} />
            </div>
            {errors.items && <p className="text-xs font-medium text-danger">{errors.items}</p>}
            {f.items.length === 0 ? (
              <EmptyState icon={<Package />} title="Belum ada layanan" description="Cari & pilih layanan di kotak di atas." className="rounded-xl border border-dashed border-border py-8" />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-surface-2 text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2 text-left">Layanan</th>
                      <th className="px-3 py-2 text-left">Kategori</th>
                      <th className="w-24 px-3 py-2 text-center">Qty</th>
                      <th className="px-3 py-2 text-right">Tarif</th>
                      <th className="w-12" />
                    </tr>
                  </thead>
                  <tbody>
                    {f.items.map((i, idx) => (
                      <tr key={i.layanan_id} className="border-t border-border">
                        <td className="px-3 py-2">{i.nama}</td>
                        <td className="px-3 py-2 text-muted">{i.kategori}</td>
                        <td className="px-3 py-1.5">
                          {/* 1–100, divalidasi saat simpan (dulu dijepit per ketukan: hapus angka → langsung jadi 1). */}
                          <AngkaInput
                            bulat
                            aria-label={`Jumlah ${i.nama}`}
                            className="h-8 text-center"
                            // Pemeriksaan penunjang diorder sekali (server menolak qty > 1).
                            disabled={KATEGORI_PENUNJANG.has(i.kategori ?? "")}
                            value={i.qty}
                            invalid={qtySalah(i.qty)}
                            onChange={(v) => setF({ ...f, items: f.items.map((x, j) => (j === idx ? { ...x, qty: v } : x)) })}
                          />
                        </td>
                        <td className="tabular px-3 py-2 text-right">{rupiah(i.tarif * Number(i.qty || 0))}</td>
                        <td className="px-2">
                          <Button size="icon" variant="danger-ghost" aria-label={`Hapus ${i.nama}`} onClick={() => setF({ ...f, items: f.items.filter((_, j) => j !== idx) })}>
                            <Trash2 />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-border bg-surface-2/50 font-semibold">
                      <td colSpan={3} className="px-3 py-2 text-right">
                        Total tarif item
                      </td>
                      <td className="tabular px-3 py-2 text-right">{rupiah(total)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          <Field label="Deskripsi">
            <Textarea rows={2} value={f.deskripsi} onChange={(e) => setF({ ...f, deskripsi: e.target.value })} maxLength={500} />
          </Field>
        </div>
      )}
    </Drawer>
  );
}

export function PaketPage() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const action = usePaketAction();
  const bolehKelola = can("paket.kelola");
  const [s, setS] = useUrlState({ q: "", jenis: "", aktif: "", page: "1" });
  const { data, isLoading, error, refetch } = usePaketList({ q: s.q, jenis: s.jenis, aktif: s.aktif, page: Number(s.page), limit: 20 });
  const [edit, setEdit] = useState<{ open: boolean; id: number | null }>({ open: false, id: null });

  const hapus = async (p: Paket) => {
    if (!(await confirm({ title: `Hapus paket ${p.nama}?`, description: "Paket yang pernah dipakai tetap tercatat di riwayat kunjungan.", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await action.mutateAsync({ method: "delete", path: `/paket/${p.id}` });
      toast.success("Paket dihapus");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const columns: Column<Paket>[] = [
    { key: "kode", header: "Kode", className: "w-36", cell: (r) => <span className="font-mono text-xs font-semibold">{r.kode}</span> },
    {
      key: "nama",
      header: "Nama paket",
      cell: (r) => (
        <div>
          <p className="font-semibold">{r.nama}</p>
          {r.deskripsi && <p className="line-clamp-1 text-xs text-muted">{r.deskripsi}</p>}
        </div>
      ),
    },
    { key: "jenis", header: "Jenis", cell: (r) => <Badge tone={r.jenis === "MCU" ? "accent" : "neutral"}>{r.jenis === "MCU" ? "MCU" : "Umum"}</Badge>, hideOnMobile: true },
    { key: "item", header: "Isi", align: "center", cell: (r) => `${r.jumlah_item ?? 0} layanan`, hideOnMobile: true },
    {
      key: "harga",
      header: "Tagihan",
      align: "right",
      cell: (r) =>
        r.mode_tagih === "PAKET" ? (
          <div>
            <p className="tabular font-semibold">{rupiah(r.harga_paket)}</p>
            <p className="tabular text-xs text-subtle line-through">{rupiah(r.total_item)}</p>
          </div>
        ) : (
          <div>
            <p className="tabular">{rupiah(r.total_item)}</p>
            <p className="text-xs text-subtle">per item</p>
          </div>
        ),
    },
    { key: "aktif", header: "Status", cell: (r) => (r.aktif ? <Badge tone="success" dot>Aktif</Badge> : <Badge>Nonaktif</Badge>) },
    ...(bolehKelola
      ? [
          {
            key: "aksi",
            header: "",
            className: "w-24",
            cell: (r: Paket) => (
              <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                <Button size="icon" variant="ghost" aria-label={`Ubah ${r.nama}`} onClick={() => setEdit({ open: true, id: r.id })}>
                  <Pencil />
                </Button>
                <Button size="icon" variant="danger-ghost" aria-label={`Hapus ${r.nama}`} onClick={() => hapus(r)}>
                  <Trash2 />
                </Button>
              </div>
            ),
          } satisfies Column<Paket>,
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Paket Layanan"
        description="Bundle pemeriksaan & tindakan untuk order cepat, MCU, atau tarif paket."
        actions={
          bolehKelola && (
            <Button icon={<Plus />} onClick={() => setEdit({ open: true, id: null })}>
              Paket Baru
            </Button>
          )
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="Cari kode / nama paket" className="w-full sm:w-80" />
          <Select className="w-44" value={s.jenis} onChange={(e) => setS({ jenis: e.target.value, page: "1" })} placeholder="Semua jenis" options={[{ value: "UMUM", label: "Umum" }, { value: "MCU", label: "MCU" }]} />
          <Select className="w-40" value={s.aktif} onChange={(e) => setS({ aktif: e.target.value, page: "1" })} placeholder="Semua status" options={[{ value: "true", label: "Aktif" }, { value: "false", label: "Nonaktif" }]} />
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          onRowClick={bolehKelola ? (r) => setEdit({ open: true, id: r.id }) : undefined}
          empty={<EmptyState icon={<Package />} title="Belum ada paket" description={s.q ? "Tidak ada paket yang cocok dengan pencarian." : "Buat paket pertama untuk mempercepat order."} />}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border p-4" />
      </Card>
      <PaketEditor id={edit.id} open={edit.open} onOpenChange={(o) => setEdit((e) => ({ ...e, open: o }))} />
    </div>
  );
}
