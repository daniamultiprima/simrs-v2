"use client";

/**
 * Tab TINDAKAN — layanan yang diberikan. Setiap tindakan langsung masuk ke
 * tagihan pasien (tarif sesuai kelas). Pembatalan wajib beralasan & gagal
 * otomatis bila tagihan sudah difinalkan kasir.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Plus, Syringe, Trash2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalJam } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import type { Option } from "@/lib/types";
import { useTindakan, useTindakanMutations } from "../api";
import type { Tindakan } from "../types";

export function TindakanTab({ kunjunganId, writable }: { kunjunganId: number; writable: boolean }) {
  const { user } = useAuth();
  const { data, isLoading } = useTindakan(kunjunganId);
  const { create, remove } = useTindakanMutations(kunjunganId);
  const confirm = useConfirm();
  const [layanan, setLayanan] = useState<Option<number> | null>(null);
  const [qty, setQty] = useState<number | "">(1);
  const [pelaksana, setPelaksana] = useState<number | null>(null);
  const [catatan, setCatatan] = useState("");

  const total = (data ?? []).reduce((s, t) => s + Number(t.subtotal), 0);

  const submit = async () => {
    if (!layanan) return;
    const n = qty === "" ? NaN : qty;
    if (!Number.isInteger(n) || n <= 0) return toast.error("Jumlah harus bilangan bulat lebih dari 0");
    try {
      await create.mutateAsync({ layanan_id: Number(layanan.value), qty: n, pelaksana_id: pelaksana, catatan: catatan || null });
      toast.success(`${layanan.label.split(" — ").pop()} dicatat & masuk tagihan`);
      setLayanan(null);
      setQty(1);
      setCatatan("");
    } catch (e) {
      toastGagal(e);
    }
  };

  const onDelete = async (t: Tindakan) => {
    const r = await confirm({ title: `Batalkan "${t.layanan_nama}"?`, description: "Item tagihan terkait ikut dibatalkan.", tone: "danger", reason: true, confirmText: "Batalkan tindakan" });
    if (!r || r === true) return;
    try {
      await remove.mutateAsync({ id: t.id, alasan: r.reason });
      toast.success("Tindakan dibatalkan");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="space-y-5">
      {writable && (
        <Card>
          <CardHeader title="Catat tindakan" description="Tarif mengikuti master tarif & kelas rawat pasien. Biaya administrasi & kamar sudah otomatis masuk tagihan." icon={<Syringe />} />
          <div className="grid gap-3 md:grid-cols-[2fr_100px_1fr_1fr_auto] md:items-end">
            <Field label="Tindakan / layanan" required>
              <Combobox<number>
                // Tanpa layanan yang sudah ditagihkan otomatis (administrasi pendaftaran, kamar) — lihat backend rme/tindakan.js.
                endpoint={`/rme/kunjungan/${kunjunganId}/tindakan/layanan`}
                value={layanan ? Number(layanan.value) : null}
                onChange={(_, opt) => setLayanan(opt)}
                placeholder="Cari tindakan (mis. nebulizer, hecting)"
                renderOption={(o) => (
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate">{o.label}</span>
                    {typeof o.tarif === "number" && <span className="tabular shrink-0 text-xs text-muted">{rupiah(o.tarif)}</span>}
                  </span>
                )}
              />
            </Field>
            <Field label="Jumlah" error={qty !== "" && !(Number.isInteger(qty) && qty > 0) ? "Bilangan bulat ≥ 1" : undefined}>
              <AngkaInput bulat value={qty} onChange={setQty} invalid={qty !== "" && !(Number.isInteger(qty) && qty > 0)} />
            </Field>
            <Field label="Pelaksana">
              <Combobox endpoint="/master/nakes/options" value={pelaksana} onChange={(v) => setPelaksana(v as number | null)} placeholder={user?.nakesId ? "Saya sendiri" : "Pilih nakes"} />
            </Field>
            <Field label="Catatan">
              <Input value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={255} />
            </Field>
            <Button icon={<Plus />} onClick={submit} disabled={!layanan} loading={create.isPending}>
              Tambah
            </Button>
          </div>
        </Card>
      )}

      <Card padded={false}>
        <DataTable<Tindakan>
          rows={data}
          loading={isLoading}
          rowKey={(t) => t.id}
          empty={<EmptyState icon={<Syringe />} title="Belum ada tindakan" />}
          columns={[
            { key: "waktu", header: "Waktu", cell: (t) => <span className="whitespace-nowrap">{tanggalJam(t.waktu)}</span> },
            { key: "layanan", header: "Tindakan", cell: (t) => (<div><p className="font-semibold">{t.layanan_nama}</p><p className="text-xs text-muted">{t.layanan_kode} · {t.unit_nama}{t.catatan ? ` · ${t.catatan}` : ""}</p></div>) },
            { key: "kategori", header: "Kategori", cell: (t) => <Badge>{t.kategori.toLowerCase()}</Badge>, hideOnMobile: true },
            { key: "pelaksana", header: "Pelaksana", cell: (t) => t.pelaksana_nama ?? "-", hideOnMobile: true },
            { key: "qty", header: "Jml", align: "right", cell: (t) => <span className="tabular">{angka(t.qty, 2)}</span> },
            { key: "tarif", header: "Tarif", align: "right", cell: (t) => <span className="tabular">{rupiah(t.tarif)}</span> },
            { key: "subtotal", header: "Subtotal", align: "right", cell: (t) => <span className="tabular font-semibold">{rupiah(t.subtotal)}</span> },
            {
              key: "aksi",
              header: "",
              align: "right",
              cell: (t) =>
                writable ? (
                  <Button variant="danger-ghost" size="icon-sm" onClick={() => onDelete(t)} aria-label="Batalkan">
                    <Trash2 />
                  </Button>
                ) : null,
            },
          ]}
        />
        {Boolean(data?.length) && (
          <div className="flex justify-end gap-6 border-t border-border px-4 py-3 text-sm">
            <span className="text-muted">Total tindakan</span>
            <span className="tabular font-extrabold">{rupiah(total)}</span>
          </div>
        )}
      </Card>
    </div>
  );
}
