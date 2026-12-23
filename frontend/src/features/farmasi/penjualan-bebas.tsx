"use client";

/**
 * PENJUALAN BEBAS / RESEP LUAR — pembeli tanpa registrasi kunjungan.
 * Membuat resep jenis BEBAS + tagihan tersendiri (dibayar di kasir).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Plus, ShoppingBag, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { parseRupiah } from "@/lib/standar/uang";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { useFarmasiAction } from "./api";
import { BARANG_FARMASI } from "@/features/farmasi/jenis-barang";

type Row = { key: number; barang_id: number | null; label?: string; qty: string; signa: string };
let n = 0;
const row = (): Row => ({ key: ++n, barang_id: null, qty: "", signa: "" });

export function PenjualanBebasModal({ open, onOpenChange, depoId, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; depoId: number | null; onCreated: (id: number) => void }) {
  const action = useFarmasiAction();
  const [nama, setNama] = useState("");
  // Resep luar: dokter penulis WAJIB bila ada obat keras/psikotropika/narkotika (divalidasi server).
  const [dokterLuar, setDokterLuar] = useState("");
  const [catatan, setCatatan] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Galat kolom hilang begitu kolomnya diperbaiki (bukan menunggu kirim ulang).
  const clearErr = (k: string) =>
    setErrors((e) => {
      if (!(k in e)) return e;
      const n = { ...e };
      delete n[k];
      return n;
    });
  const [rows, setRows] = useState<Row[]>([row()]);
  // Jumlah boleh format Indonesia ("1,5"); Number("1,5") = NaN.
  const qtyOf = (r: Row) => parseRupiah(r.qty) ?? NaN;

  const submit = async () => {
    const items = rows.filter((r) => r.barang_id);
    if (!nama.trim()) return toast.error("Nama pembeli wajib diisi");
    if (!items.length) return toast.error("Tambahkan minimal satu obat");
    if (items.some((r) => !(qtyOf(r) > 0) || !r.signa.trim())) return toast.error("Lengkapi jumlah & aturan pakai setiap obat");
    setErrors({});
    try {
      const res = await action.mutateAsync({
        path: "/farmasi/penjualan-bebas",
        body: {
          depo_id: depoId,
          nama_pembeli: nama.trim(),
          dokter_luar: dokterLuar.trim() || null,
          catatan: catatan.trim() || null,
          items: items.map((r) => ({ barang_id: r.barang_id, qty: qtyOf(r), signa: r.signa.trim() })),
        },
      });
      toast.success(`Transaksi ${res.no_resep} dibuat`);
      setNama("");
      setDokterLuar("");
      setCatatan("");
      setRows([row()]);
      onOpenChange(false);
      onCreated(res.id);
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <ShoppingBag className="size-5 text-primary-600" /> Penjualan Bebas / Resep Luar
        </span>
      }
      description="Obat untuk pembeli tanpa registrasi. Tagihan dibayar di kasir."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending} disabled={!depoId}>
            Buat Transaksi
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4">
          <Field label="Nama pembeli" required error={errors.nama_pembeli} hint="Untuk pasien terdaftar, gunakan resep dari kunjungan agar tercatat di rekam medis.">
            <Input value={nama} onChange={(e) => { setNama(e.target.value); clearErr("nama_pembeli"); }} maxLength={150} invalid={Boolean(errors.nama_pembeli)} />
          </Field>
          <Field label="Dokter penulis resep luar (nama & SIP)" error={errors.dokter_luar} hint="Wajib bila ada obat keras, psikotropika, atau narkotika.">
            <Input value={dokterLuar} onChange={(e) => { setDokterLuar(e.target.value); clearErr("dokter_luar"); }} maxLength={150} invalid={Boolean(errors.dokter_luar)} placeholder="mis. dr. Andi, SIP 123/2025" />
          </Field>
          <Field label="Catatan">
            <Input value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={400} />
          </Field>
        </div>
        {rows.map((r) => (
          // Layar sempit: nama obat satu baris penuh (tidak terpotong), jumlah + aturan pakai di bawahnya.
          <div key={r.key} className="grid grid-cols-[80px_minmax(0,1fr)_36px] gap-2 sm:grid-cols-[minmax(0,2fr)_90px_minmax(0,1.3fr)_36px]">
            <div className="col-span-3 min-w-0 sm:col-span-1">
              <Combobox<number>
                endpoint="/master/barang/options"
                params={BARANG_FARMASI}
                value={r.barang_id}
                initialLabel={r.label}
                onChange={(v, o) => setRows((l) => l.map((x) => (x.key === r.key ? { ...x, barang_id: v, label: o?.label } : x)))}
                placeholder="Cari obat"
              />
            </div>
            <Input inputMode="decimal" placeholder="Jml" value={r.qty} onChange={(e) => setRows((l) => l.map((x) => (x.key === r.key ? { ...x, qty: e.target.value } : x)))} />
            <Input placeholder="Aturan pakai" value={r.signa} onChange={(e) => setRows((l) => l.map((x) => (x.key === r.key ? { ...x, signa: e.target.value } : x)))} />
            <Button variant="danger-ghost" size="icon" onClick={() => setRows((l) => (l.length > 1 ? l.filter((x) => x.key !== r.key) : [row()]))} aria-label="Hapus">
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setRows((l) => [...l, row()])}>
          Tambah obat
        </Button>
      </div>
    </Modal>
  );
}
