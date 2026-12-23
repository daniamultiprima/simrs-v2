"use client";

/**
 * HARGA OBAT PER JENIS PENJAMIN — margin/harga jual berbeda untuk Umum, BPJS,
 * Asuransi, Perusahaan. Prioritas: aturan barang > golongan > default jenis > harga jual master.
 * Harga tersimpan di resep saat diresepkan (snapshot) — perubahan aturan tidak mengubah resep lama.
 */
import { useState } from "react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Calculator, Pill, Plus, Trash2 } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah } from "@/lib/format";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { DataTable } from "@/components/ui/data-table";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { BARANG_FARMASI } from "@/features/farmasi/jenis-barang";

const JENIS = [
  { value: "UMUM", label: "Umum" },
  { value: "BPJS", label: "BPJS / JKN" },
  { value: "ASURANSI", label: "Asuransi" },
  { value: "PERUSAHAAN", label: "Perusahaan" },
  { value: "JAMINAN_LAIN", label: "Jaminan lain" },
];
const GOLONGAN = [
  { value: "BEBAS", label: "Obat bebas" },
  { value: "BEBAS_TERBATAS", label: "Bebas terbatas" },
  { value: "KERAS", label: "Obat keras" },
  { value: "PSIKOTROPIKA", label: "Psikotropika" },
  { value: "NARKOTIKA", label: "Narkotika" },
  { value: "LAINNYA", label: "Lainnya" },
];

type Aturan = { id: number; penjamin_jenis: string; barang_id: number | null; golongan: string | null; margin_persen: number | null; harga_tetap: number | null; barang_kode: string | null; barang_nama: string | null; harga_beli: number | null; harga_jual: number | null };
type Form = { penjamin_jenis: string; cakupan: "DEFAULT" | "GOLONGAN" | "BARANG"; golongan: string; barang_id: number | null; margin_persen: number | ""; harga_tetap: number | "" };

export function HargaObatPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [s, set] = useUrlState({ jenis: "" });
  const [form, setForm] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [simBarang, setSimBarang] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const boleh = can("penjamin.kontrak");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["kontrak", "harga-obat", s.jenis],
    queryFn: ({ signal }) => api.get<Aturan[]>("/kontrak/harga-obat", { penjamin_jenis: s.jenis || undefined }, signal),
  });
  const { data: sim } = useQuery({
    queryKey: ["kontrak", "harga-obat", "sim", simBarang],
    queryFn: ({ signal }) => api.get<Record<string, number | null>>("/kontrak/harga-obat/simulasi", { barang_id: simBarang! }, signal),
    enabled: Boolean(simBarang),
  });

  const simpan = async () => {
    if (!form) return;
    setErrors({});
    // Tanpa obat/golongan terpilih, server menganggap aturan berlaku untuk SEMUA obat —
    // "Obat tertentu" yang lupa dipilih diam-diam menjadi aturan umum. Cegah di sini.
    if (form.cakupan === "BARANG" && !form.barang_id) return setErrors({ barang_id: "Pilih obat" });
    if (form.cakupan === "GOLONGAN" && !form.golongan) return setErrors({ golongan: "Pilih golongan" });
    // NaN (teks tidak valid) dulu terkirim null = "tanpa margin" tanpa peringatan.
    if (form.margin_persen !== "" && !(form.margin_persen >= 0 && form.margin_persen <= 500)) return setErrors({ margin_persen: "Isi 0–500 (contoh 25 atau 12,5)" });
    setBusy(true);
    try {
      await api.put("/kontrak/harga-obat", {
        penjamin_jenis: form.penjamin_jenis,
        barang_id: form.cakupan === "BARANG" ? form.barang_id : null,
        golongan: form.cakupan === "GOLONGAN" ? form.golongan : null,
        margin_persen: form.margin_persen === "" ? null : form.margin_persen,
        harga_tetap: form.cakupan === "BARANG" && form.harga_tetap !== "" ? form.harga_tetap : null,
      });
      toast.success("Aturan harga disimpan");
      setForm(null);
      qc.invalidateQueries({ queryKey: ["kontrak", "harga-obat"] });
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setBusy(false);
    }
  };

  const hapus = async (r: Aturan) => {
    if (!(await confirm({ title: "Hapus aturan harga ini?", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await api.delete(`/kontrak/harga-obat/${r.id}`);
      toast.success("Aturan dihapus");
      qc.invalidateQueries({ queryKey: ["kontrak", "harga-obat"] });
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <>
      <PageHeader
        title="Harga Obat per Penjamin"
        description="Margin harga jual obat berbeda per jenis penjamin. Harga terkunci di resep saat diresepkan."
        actions={boleh && <Button icon={<Plus />} onClick={() => { setErrors({}); setForm({ penjamin_jenis: s.jenis || "ASURANSI", cakupan: "DEFAULT", golongan: "", barang_id: null, margin_persen: "", harga_tetap: "" }); }}>Tambah Aturan</Button>}
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_22rem]">
        <Card padded={false}>
          <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
            <Select value={s.jenis} onChange={(e) => set({ jenis: e.target.value })} className="w-52" placeholder="Semua jenis penjamin" options={JENIS} />
          </div>
          <DataTable
            rows={data}
            loading={isLoading}
            error={error ? errorMessage(error) : null}
            onRetry={refetch}
            rowKey={(r) => r.id}
            empty={<EmptyState icon={<Pill />} title="Belum ada aturan" description="Tanpa aturan, semua penjamin memakai harga jual di master barang." />}
            columns={[
              { key: "jenis", header: "Penjamin", cell: (r) => <Badge tone="primary">{JENIS.find((j) => j.value === r.penjamin_jenis)?.label ?? r.penjamin_jenis}</Badge> },
              { key: "cakupan", header: "Berlaku untuk", cell: (r) => (r.barang_id ? (<div><p className="font-semibold">{r.barang_nama}</p><p className="text-xs text-muted">{r.barang_kode}</p></div>) : r.golongan ? `Golongan: ${GOLONGAN.find((g) => g.value === r.golongan)?.label ?? r.golongan}` : <span className="font-semibold">Semua obat (default)</span>) },
              { key: "aturan", header: "Aturan", cell: (r) => (r.harga_tetap != null ? `Harga tetap Rp ${angka(Number(r.harga_tetap), 2)}` : `Margin ${angka(Number(r.margin_persen), 2)}% dari HNA`) },
              { key: "contoh", header: "Harga master", align: "right", hideOnMobile: true, className: "tabular text-xs text-muted", cell: (r) => (r.barang_id ? `${rupiah(r.harga_beli)} → ${rupiah(r.harga_jual)}` : "-") },
              { key: "aksi", header: "", align: "right", cell: (r) => boleh && <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" onClick={() => hapus(r)}><Trash2 /></Button> },
            ]}
          />
        </Card>

        <Card>
          <CardHeader title="Simulasi harga" icon={<Calculator />} description="Harga jual efektif satu obat untuk tiap jenis penjamin." />
          <Combobox endpoint="/master/barang/options"
              params={BARANG_FARMASI} value={simBarang} onChange={(v) => setSimBarang(v as number | null)} placeholder="Pilih obat" />
          {sim && (
            <ul className="mt-4 divide-y divide-border text-sm">
              {JENIS.map((j) => (
                <li key={j.value} className="flex items-center justify-between py-2">
                  <span>{j.label}</span>
                  <b className="tabular">{sim[j.value] != null ? rupiah(sim[j.value]) : "-"}</b>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Modal
        open={!!form}
        onOpenChange={(o) => !o && setForm(null)}
        title="Aturan harga obat"
        description="Jika aturan dengan cakupan yang sama sudah ada, nilainya diperbarui."
        onSubmit={simpan}
        footer={<><Button variant="ghost" onClick={() => setForm(null)}>Batal</Button><Button type="submit" loading={busy}>Simpan</Button></>}
      >
        {form && (
          <FormGrid>
            <Field label="Jenis penjamin" required>
              <Select value={form.penjamin_jenis} onChange={(e) => setForm({ ...form, penjamin_jenis: e.target.value })} options={JENIS} />
            </Field>
            <Field label="Berlaku untuk" required>
              <Select value={form.cakupan} onChange={(e) => setForm({ ...form, cakupan: e.target.value as Form["cakupan"], harga_tetap: "" })} options={[{ value: "DEFAULT", label: "Semua obat" }, { value: "GOLONGAN", label: "Golongan obat" }, { value: "BARANG", label: "Obat tertentu" }]} />
            </Field>
            {form.cakupan === "GOLONGAN" && (
              <Field label="Golongan" required error={errors.golongan} className="sm:col-span-2">
                <Select value={form.golongan} onChange={(e) => setForm({ ...form, golongan: e.target.value })} placeholder="Pilih golongan" options={GOLONGAN} />
              </Field>
            )}
            {form.cakupan === "BARANG" && (
              <Field label="Obat" required error={errors.barang_id} className="sm:col-span-2">
                <Combobox endpoint="/master/barang/options"
              params={BARANG_FARMASI} value={form.barang_id} onChange={(v) => setForm({ ...form, barang_id: v as number | null })} placeholder="Cari obat" />
              </Field>
            )}
            <Field label="Margin dari HNA (%)" error={errors.margin_persen} hint="mis. 25 → harga jual = HNA × 1,25">
              <AngkaInput value={form.margin_persen} trailing="%" invalid={!!errors.margin_persen} onChange={(n) => setForm({ ...form, margin_persen: n })} />
            </Field>
            {form.cakupan === "BARANG" && (
              <Field label="atau harga tetap (Rp)" error={errors.harga_tetap} hint="Mengalahkan margin">
                <UangInput desimal={2} value={form.harga_tetap} invalid={!!errors.harga_tetap} onChange={(n) => setForm({ ...form, harga_tetap: n })} />
              </Field>
            )}
            {form.penjamin_jenis === "BPJS" && <Alert tone="info" className="sm:col-span-2">Untuk JKN, harga obat mengikuti e-Katalog/Formularium Nasional — atur sesuai kebijakan RS.</Alert>}
          </FormGrid>
        )}
      </Modal>
    </>
  );
}
