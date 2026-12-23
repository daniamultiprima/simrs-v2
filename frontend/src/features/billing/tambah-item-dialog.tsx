"use client";

/**
 * TAMBAH ITEM MANUAL (izin kasir.item) — item ad-hoc yang belum tercatat dari pelayanan,
 * dipilih dari master layanan/tarif (termasuk item ADMINISTRASI). Harga TIDAK bisa diketik:
 * memakai tarif yang berlaku untuk kelas kunjungan. Alasan wajib (tercatat di audit & rincian).
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah } from "@/lib/format";
import type { Option } from "@/lib/types";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { AngkaInput } from "@/components/ui/standar-input";
import { useBillingAction, type TagihanDetail } from "./api";

type OpsiLayanan = Option<number> & { tarif?: number; kategori?: string };

const KATEGORI = [
  { value: "", label: "Semua kategori" },
  { value: "ADMINISTRASI", label: "Administrasi" },
  { value: "KONSULTASI", label: "Konsultasi" },
  { value: "TINDAKAN", label: "Tindakan" },
  { value: "LAB", label: "Laboratorium" },
  { value: "RADIOLOGI", label: "Radiologi" },
  { value: "KAMAR", label: "Kamar" },
  { value: "VISITE", label: "Visite" },
  { value: "GIZI", label: "Gizi" },
  { value: "LAINNYA", label: "Lainnya" },
];

export function TambahItemDialog({ open, onOpenChange, tagihan }: { open: boolean; onOpenChange: (o: boolean) => void; tagihan: TagihanDetail }) {
  const action = useBillingAction();
  const [kategori, setKategori] = useState("");
  const [layanan, setLayanan] = useState<OpsiLayanan | null>(null);
  const [qty, setQty] = useState<number | "">(1);
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setKategori("");
      setLayanan(null);
      setQty(1);
      setAlasan("");
      setErr({});
    }
  }, [open]);

  const tarif = Number(layanan?.tarif ?? 0);
  const q = typeof qty === "number" && Number.isFinite(qty) ? qty : 0;
  const subtotal = Math.round(q * tarif * 100) / 100;

  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!layanan) e.layanan = "Pilih layanan / tarif";
    if (!(q > 0)) e.qty = "Jumlah harus lebih dari 0";
    else if (q > 1000) e.qty = "Jumlah maksimal 1.000";
    if (alasan.trim().length < 3) e.alasan = "Alasan minimal 3 karakter";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await action.mutateAsync({ method: "post", path: `/billing/tagihan/${tagihan.id}/item`, body: { layanan_id: layanan!.value, qty: q, alasan: alasan.trim() } });
      toast.success(`Item "${layanan!.label}" ditambahkan`);
      onOpenChange(false);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Tambah Item Tagihan"
      description={`${tagihan.no_tagihan} · ${tagihan.pasien_nama ?? "-"}`}
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending}>
            Tambahkan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Kategori">
            <Select value={kategori} onChange={(e) => { setKategori(e.target.value); setLayanan(null); }} options={KATEGORI} aria-label="Kategori layanan" />
          </Field>
          <Field label="Jumlah (qty)" required error={err.qty}>
            <AngkaInput value={qty} onChange={setQty} invalid={Boolean(err.qty)} aria-label="Jumlah" />
          </Field>
        </FormGrid>
        <Field label="Layanan / tarif" required error={err.layanan} hint="Tarif mengikuti master tarif untuk kelas kunjungan — tidak dapat diubah di kasir.">
          <Combobox<number>
            endpoint={`/billing/tagihan/${tagihan.id}/layanan-options`}
            params={{ kategori: kategori || undefined }}
            value={layanan?.value ?? null}
            onChange={(_v, opt) => setLayanan(opt as OpsiLayanan | null)}
            placeholder="Cari kode / nama layanan"
            invalid={Boolean(err.layanan)}
            renderOption={(o) => (
              <span className="flex w-full items-center justify-between gap-3">
                <span className="min-w-0 truncate">{o.label}</span>
                <span className="tabular shrink-0 text-xs text-muted">{rupiah(Number((o as OpsiLayanan).tarif ?? 0))}</span>
              </span>
            )}
          />
        </Field>
        <Field label="Alasan penambahan" required error={err.alasan} hint="Mis. tindakan belum dicatat petugas, biaya administrasi tambahan.">
          <Textarea rows={2} value={alasan} maxLength={255} onChange={(e) => setAlasan(e.target.value)} invalid={Boolean(err.alasan)} aria-label="Alasan penambahan" />
        </Field>
        <div className="flex items-center justify-between rounded-xl bg-surface-2 px-4 py-3 text-sm">
          <span className="text-muted">{layanan ? `${q.toLocaleString("id-ID")} × ${rupiah(tarif)}` : "Subtotal"}</span>
          <span className="tabular text-lg font-extrabold">{rupiah(subtotal)}</span>
        </div>
      </div>
    </Modal>
  );
}
