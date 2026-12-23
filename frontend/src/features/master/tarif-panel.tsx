"use client";

/**
 * PANEL TARIF — tampil di form ubah layanan.
 * Tarif tidak diubah di tempat; buat tarif baru dengan tanggal berlaku baru
 * sehingga riwayat tarif lama tetap tersimpan (penting untuk audit & klaim).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { useConfirm } from "@/components/ui/confirm";
import { Spinner } from "@/components/ui/feedback";
import { UangInput } from "@/components/ui/standar-input";

type Tarif = { id: number; kelas_id: number | null; kelas_nama: string | null; jasa_sarana: number; jasa_pelayanan: number; bahan: number; total: number; berlaku_mulai: string };

const empty = () => ({ kelas_id: null as number | null, berlaku_mulai: toInputDate(), jasa_sarana: "" as number | "", jasa_pelayanan: "" as number | "", bahan: "" as number | "" });

export function TarifPanel({ layananId }: { layananId: number }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const key = ["master", "tarif", "layanan", layananId];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => api.get<Tarif[]>("/master/tarif", { layanan_id: layananId, limit: 100 }) });
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);

  const today = toInputDate();
  // Tarif yang sedang berlaku per kelas = tanggal berlaku terbaru yang ≤ hari ini.
  const aktifIds = new Set<number>();
  const seen = new Set<string>();
  for (const t of data ?? []) {
    const k = String(t.kelas_id ?? "semua");
    if (t.berlaku_mulai <= today && !seen.has(k)) {
      seen.add(k);
      aktifIds.add(t.id);
    }
  }

  const total = Number(form.jasa_sarana || 0) + Number(form.jasa_pelayanan || 0) + Number(form.bahan || 0);

  const add = async () => {
    setSaving(true);
    try {
      await api.post("/master/tarif", {
        layanan_id: layananId,
        kelas_id: form.kelas_id,
        berlaku_mulai: form.berlaku_mulai,
        jasa_sarana: Number(form.jasa_sarana || 0),
        jasa_pelayanan: Number(form.jasa_pelayanan || 0),
        bahan: Number(form.bahan || 0),
      });
      toast.success("Tarif ditambahkan");
      setForm(empty());
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["master", "layanan"] });
    } catch (e) {
      if (e instanceof ApiError && e.code === "DUPLICATE") toast.error("Tarif untuk kelas & tanggal berlaku itu sudah ada");
      else toastGagal(e, { judul: "Gagal menyimpan tarif" });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (t: Tarif) => {
    if (!(await confirm({ title: "Hapus tarif ini?", description: `${t.kelas_nama ?? "Semua kelas"} · berlaku ${tanggalSingkat(t.berlaku_mulai)} · ${rupiah(t.total)}`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await api.delete(`/master/tarif/${t.id}`);
      toast.success("Tarif dihapus");
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["master", "layanan"] });
    } catch (e) {
      toastGagal(e, { judul: "Gagal menghapus" });
    }
  };

  return (
    <section className="mt-8 border-t border-border pt-6">
      <h3 className="text-sm font-bold">Tarif</h3>
      <p className="mb-4 text-xs text-muted">Tarif dengan tanggal berlaku terbaru (≤ hari ini) yang dipakai. Tarif per kelas mengalahkan tarif &quot;semua kelas&quot;.</p>

      {isLoading ? (
        <Spinner />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-xs text-muted">
              <tr>
                <th className="px-3 py-2 text-left">Kelas</th>
                <th className="px-3 py-2 text-left">Berlaku</th>
                <th className="px-3 py-2 text-right">Sarana</th>
                <th className="px-3 py-2 text-right">Pelayanan</th>
                <th className="px-3 py-2 text-right">Bahan</th>
                <th className="px-3 py-2 text-right">Total</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {(data ?? []).length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-muted">
                    Belum ada tarif — layanan akan bernilai Rp 0.
                  </td>
                </tr>
              )}
              {data?.map((t) => (
                <tr key={t.id} className="border-t border-border">
                  <td className="px-3 py-2">{t.kelas_nama ?? "Semua kelas"}</td>
                  <td className="px-3 py-2">
                    {tanggalSingkat(t.berlaku_mulai)} {aktifIds.has(t.id) && <Badge tone="success">Berlaku</Badge>}
                    {t.berlaku_mulai > today && <Badge tone="info">Akan datang</Badge>}
                  </td>
                  <td className="tabular px-3 py-2 text-right">{rupiah(t.jasa_sarana)}</td>
                  <td className="tabular px-3 py-2 text-right">{rupiah(t.jasa_pelayanan)}</td>
                  <td className="tabular px-3 py-2 text-right">{rupiah(t.bahan)}</td>
                  <td className="tabular px-3 py-2 text-right font-bold">{rupiah(t.total)}</td>
                  <td className="px-1">
                    <Button variant="danger-ghost" size="icon-sm" onClick={() => remove(t)} aria-label="Hapus tarif">
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-surface-2 p-4 sm:grid-cols-3">
        <Field label="Kelas">
          <Combobox endpoint="/master/kelas/options" value={form.kelas_id} onChange={(v) => setForm((f) => ({ ...f, kelas_id: (v as number) ?? null }))} placeholder="Semua kelas" />
        </Field>
        <Field label="Berlaku mulai">
          <Input type="date" value={form.berlaku_mulai} onChange={(e) => setForm((f) => ({ ...f, berlaku_mulai: e.target.value }))} />
        </Field>
        <Field label="Jasa sarana">
          <UangInput value={form.jasa_sarana} onChange={(v) => setForm((f) => ({ ...f, jasa_sarana: v }))} />
        </Field>
        <Field label="Jasa pelayanan">
          <UangInput value={form.jasa_pelayanan} onChange={(v) => setForm((f) => ({ ...f, jasa_pelayanan: v }))} />
        </Field>
        <Field label="Bahan / BMHP">
          <UangInput value={form.bahan} onChange={(v) => setForm((f) => ({ ...f, bahan: v }))} />
        </Field>
        <div className="flex flex-col justify-end gap-1">
          <p className="text-xs text-muted">Total: <b className="tabular text-fg">{rupiah(total)}</b></p>
          <Button size="sm" icon={<Plus />} onClick={add} loading={saving} disabled={!form.berlaku_mulai}>
            Tambah tarif
          </Button>
        </div>
      </div>
    </section>
  );
}
