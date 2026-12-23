"use client";

/**
 * Form header kontrak penjamin (asuransi / perusahaan / jaminan lain).
 * Aturan diskon, eksklusi & tingkat peserta diatur di halaman detail.
 */
import { useState } from "react";
import { toast } from "sonner";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/modal";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { PENJAMIN_KONTRAK, useKontrakMutation, type Kontrak, type KontrakLengkap } from "./api";

type FormState = {
  penjamin_id: number | null;
  no_kontrak: string;
  nama: string;
  berlaku_mulai: string;
  berlaku_sampai: string;
  jenis_tagihan: "KOLEKTIF" | "PER_KUNJUNGAN";
  termin_hari: number | "";
  kelas_hak_id: number | null;
  wajib_jaminan: boolean;
  hanya_peserta: boolean;
  plafon_kunjungan: number | "";
  plafon_tahunan: number | "";
  /** Risk sharing peserta asuransi (POJK 36/2025). */
  rs_aktif: boolean;
  rs_persen: number | "";
  rs_maks_rj: number | "";
  rs_maks_ri: number | "";
  rs_berlaku_mulai: string;
  catatan: string;
  aktif: boolean;
};

function initial(k?: Kontrak | null): FormState {
  const now = new Date();
  const akhir = new Date(now.getFullYear(), 11, 31);
  return {
    penjamin_id: k?.penjamin_id ?? null,
    no_kontrak: k?.no_kontrak ?? "",
    nama: k?.nama ?? "",
    berlaku_mulai: k?.berlaku_mulai?.slice(0, 10) ?? toInputDate(now),
    berlaku_sampai: k?.berlaku_sampai?.slice(0, 10) ?? toInputDate(akhir),
    jenis_tagihan: k?.jenis_tagihan ?? "KOLEKTIF",
    termin_hari: Number(k?.termin_hari ?? 30),
    kelas_hak_id: k?.kelas_hak_id ?? null,
    wajib_jaminan: Boolean(k?.wajib_jaminan),
    hanya_peserta: Boolean(k?.hanya_peserta),
    plafon_kunjungan: k?.plafon_kunjungan != null ? Number(k.plafon_kunjungan) : "",
    plafon_tahunan: k?.plafon_tahunan != null ? Number(k.plafon_tahunan) : "",
    rs_aktif: Boolean(k?.rs_aktif),
    rs_persen: k?.rs_persen != null ? Number(k.rs_persen) : 5,
    // Kontrak lama: null = tanpa batas; kontrak baru: bawaan POJK (Rp300 rb RJ / Rp3 jt RI).
    rs_maks_rj: k ? (k.rs_maks_rj != null ? Number(k.rs_maks_rj) : "") : 300000,
    rs_maks_ri: k ? (k.rs_maks_ri != null ? Number(k.rs_maks_ri) : "") : 3000000,
    rs_berlaku_mulai: k?.rs_berlaku_mulai?.slice(0, 10) ?? "2026-03-22",
    catatan: k?.catatan ?? "",
    aktif: k ? Boolean(k.aktif) : true,
  };
}

export function KontrakForm({
  open,
  onOpenChange,
  kontrak,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kontrak?: Kontrak | null;
  onSaved?: (k: KontrakLengkap) => void;
}) {
  // Kunci form pada id kontrak → isi ulang otomatis saat membuka kontrak lain.
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={kontrak ? `Ubah Kontrak ${kontrak.no_kontrak}` : "Kontrak Penjamin Baru"} description="Header kontrak: masa berlaku, cara penagihan, hak kelas & plafon." width="max-w-2xl" dismissable={false}>
      {open && <FormBody key={kontrak?.id ?? "baru"} kontrak={kontrak} onDone={(k) => { onOpenChange(false); onSaved?.(k); }} onCancel={() => onOpenChange(false)} />}
    </Drawer>
  );
}

function FormBody({ kontrak, onDone, onCancel }: { kontrak?: Kontrak | null; onDone: (k: KontrakLengkap) => void; onCancel: () => void }) {
  const [f, setF] = useState<FormState>(() => initial(kontrak));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mut = useKontrakMutation();
  const set = (patch: Partial<FormState>) => setF((s) => ({ ...s, ...patch }));

  const submit = async () => {
    // Termin dulu `Number(x || 0)`: kosong/teks salah diam-diam jadi 0 hari.
    if (f.termin_hari === "" || !(Number.isInteger(f.termin_hari) && f.termin_hari >= 0 && f.termin_hari <= 365)) return setErrors({ termin_hari: "Bilangan bulat 0–365 hari" });
    if (f.rs_aktif && (f.rs_persen === "" || f.rs_persen < 0 || f.rs_persen > 100)) return setErrors({ rs_persen: "Isi 0–100%" });
    if (f.rs_aktif && !f.rs_berlaku_mulai) return setErrors({ rs_berlaku_mulai: "Tanggal mulai wajib diisi" });
    setErrors({});
    const body = {
      ...f,
      termin_hari: f.termin_hari,
      plafon_kunjungan: f.plafon_kunjungan === "" ? null : f.plafon_kunjungan,
      plafon_tahunan: f.plafon_tahunan === "" ? null : f.plafon_tahunan,
      rs_persen: f.rs_persen === "" ? 5 : f.rs_persen,
      rs_maks_rj: f.rs_maks_rj === "" ? null : f.rs_maks_rj,
      rs_maks_ri: f.rs_maks_ri === "" ? null : f.rs_maks_ri,
      catatan: f.catatan || null,
    };
    try {
      const res = (await mut.mutateAsync(kontrak ? { method: "patch", path: `/kontrak/${kontrak.id}`, body } : { method: "post", path: "/kontrak", body })) as KontrakLengkap;
      toast.success(kontrak ? "Kontrak diperbarui" : "Kontrak dibuat — lanjutkan atur diskon & peserta");
      onDone(res);
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  return (
    <div className="space-y-6">
      <FormSection title="Identitas kontrak">
        <FormGrid>
          <Field label="Penjamin" required error={errors.penjamin_id} className="sm:col-span-2" hint="Hanya penjamin jenis Asuransi, Perusahaan, atau Jaminan Lain.">
            <Combobox endpoint="/master/penjamin/options" params={PENJAMIN_KONTRAK} value={f.penjamin_id} onChange={(v) => set({ penjamin_id: v as number | null })} initialLabel={kontrak?.penjamin_nama} placeholder="Pilih penjamin" invalid={!!errors.penjamin_id} />
          </Field>
          <Field label="No. kontrak / PKS" required error={errors.no_kontrak}>
            <Input value={f.no_kontrak} onChange={(e) => set({ no_kontrak: e.target.value })} maxLength={60} invalid={!!errors.no_kontrak} />
          </Field>
          <Field label="Nama kontrak" required error={errors.nama}>
            <Input value={f.nama} onChange={(e) => set({ nama: e.target.value })} maxLength={150} placeholder="mis. PKS Karyawan PT Maju 2026" invalid={!!errors.nama} />
          </Field>
          <Field label="Berlaku mulai" required error={errors.berlaku_mulai}>
            <Input type="date" value={f.berlaku_mulai} onChange={(e) => set({ berlaku_mulai: e.target.value })} />
          </Field>
          <Field label="Berlaku sampai" required error={errors.berlaku_sampai}>
            <Input type="date" value={f.berlaku_sampai} min={f.berlaku_mulai} onChange={(e) => set({ berlaku_sampai: e.target.value })} />
          </Field>
        </FormGrid>
      </FormSection>

      <FormSection title="Penagihan & hak">
        <FormGrid>
          <Field label="Cara penagihan">
            <Select value={f.jenis_tagihan} onChange={(e) => set({ jenis_tagihan: e.target.value as FormState["jenis_tagihan"] })} options={[{ value: "KOLEKTIF", label: "Kolektif (invoice periodik)" }, { value: "PER_KUNJUNGAN", label: "Per kunjungan" }]} />
          </Field>
          <Field label="Termin pembayaran (hari)" error={errors.termin_hari}>
            <AngkaInput bulat trailing="hari" value={f.termin_hari} onChange={(n) => set({ termin_hari: n })} invalid={!!errors.termin_hari} />
          </Field>
          <Field label="Hak kelas rawat inap" hint="Kosongkan bila tidak dibatasi. Selisih naik kelas ditanggung pasien.">
            <Combobox endpoint="/master/kelas/options" value={f.kelas_hak_id} onChange={(v) => set({ kelas_hak_id: v as number | null })} initialLabel={kontrak?.kelas_hak_nama ?? undefined} placeholder="Tidak dibatasi" />
          </Field>
          <div />
          <Field label="Plafon per kunjungan (Rp)" hint="Kosong = tanpa batas" error={errors.plafon_kunjungan}>
            <UangInput value={f.plafon_kunjungan} onChange={(n) => set({ plafon_kunjungan: n })} invalid={!!errors.plafon_kunjungan} />
          </Field>
          <Field label="Plafon per tahun per pasien (Rp)" hint="Kosong = tanpa batas" error={errors.plafon_tahunan}>
            <UangInput value={f.plafon_tahunan} onChange={(n) => set({ plafon_tahunan: n })} invalid={!!errors.plafon_tahunan} />
          </Field>
        </FormGrid>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Switch checked={f.wajib_jaminan} onChange={(v) => set({ wajib_jaminan: v })} label="Wajib surat jaminan (GL)" />
          <Switch checked={f.hanya_peserta} onChange={(v) => set({ hanya_peserta: v })} label="Hanya peserta terdaftar" />
          <Switch checked={f.aktif} onChange={(v) => set({ aktif: v })} label="Aktif" />
        </div>
      </FormSection>

      <FormSection title="Risk sharing peserta (POJK 36/2025)" description="Porsi risiko yang ditanggung peserta asuransi kesehatan: dihitung otomatis saat tagihan difinalkan dan menjadi bagian pasien. Nilai dapat ditimpa per tingkat/produk di halaman detail kontrak.">
        <Switch checked={f.rs_aktif} onChange={(v) => set({ rs_aktif: v })} label="Terapkan risk sharing pada kontrak ini" />
        {f.rs_aktif && (
          <FormGrid className="mt-4">
            <Field label="Porsi peserta (%)" required error={errors.rs_persen}>
              <AngkaInput value={f.rs_persen} onChange={(n) => set({ rs_persen: n })} trailing="%" invalid={!!errors.rs_persen} />
            </Field>
            <Field label="Berlaku untuk kunjungan sejak" required error={errors.rs_berlaku_mulai}>
              <Input type="date" value={f.rs_berlaku_mulai} onChange={(e) => set({ rs_berlaku_mulai: e.target.value })} />
            </Field>
            <Field label="Maks. per klaim rawat jalan/IGD" hint="Kosong = tanpa batas" error={errors.rs_maks_rj}>
              <UangInput value={f.rs_maks_rj} onChange={(n) => set({ rs_maks_rj: n })} invalid={!!errors.rs_maks_rj} />
            </Field>
            <Field label="Maks. per klaim rawat inap" hint="Kosong = tanpa batas" error={errors.rs_maks_ri}>
              <UangInput value={f.rs_maks_ri} onChange={(n) => set({ rs_maks_ri: n })} invalid={!!errors.rs_maks_ri} />
            </Field>
          </FormGrid>
        )}
      </FormSection>

      <Field label="Catatan">
        <Textarea value={f.catatan} onChange={(e) => set({ catatan: e.target.value })} maxLength={500} rows={3} />
      </Field>

      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="ghost" onClick={onCancel}>Batal</Button>
        <Button loading={mut.isPending} onClick={submit}>Simpan</Button>
      </div>
    </div>
  );
}
