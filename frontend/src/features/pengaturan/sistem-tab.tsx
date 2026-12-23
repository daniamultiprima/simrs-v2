"use client";

/**
 * SISTEM — aturan operasional: panjang No. RM, biaya administrasi otomatis,
 * depo farmasi default per jenis kunjungan, batas jam pendaftaran RJ, wajib NIK.
 */
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { Cog, Pill, ReceiptText } from "lucide-react";
import { api } from "@/lib/api";
import { rupiah } from "@/lib/format";
import type { Sistem } from "@/lib/types";
import { Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Alert, Spinner } from "@/components/ui/feedback";
import { SaveBar, SettingCard } from "./setting-card";
import { useSettingGroup } from "./use-setting-group";

type Layanan = { id: number; kode: string; nama: string; tarif: number | null };
type Unit = { id: number; nama: string };

export function SistemTab() {
  const g = useSettingGroup("sistem");
  const { data: admin } = useQuery({
    queryKey: ["master", "layanan", "admin-options"],
    queryFn: () => api.get<Layanan[]>("/master/layanan", { kategori: "ADMINISTRASI", aktif: "true", limit: 100 }),
  });
  const { data: depo } = useQuery({
    queryKey: ["master", "unit", "farmasi"],
    queryFn: () => api.get<Unit[]>("/master/unit", { jenis: "FARMASI", limit: 100 }),
  });

  if (g.isLoading || !g.draft) return <Spinner />;
  const d = g.draft;
  const contohRm = "1".padStart(Number(d.panjang_no_rm) || 8, "0");
  const depoLabel = (id: number | null) => depo?.find((u) => u.id === id)?.nama;

  const adminSelect = (key: "layanan_admin_rj" | "layanan_admin_igd" | "layanan_admin_ri", label: string) => (
    <Field label={label} hint={(() => {
      const l = admin?.find((a) => a.kode === d[key]);
      return l ? `Tarif saat ini: ${rupiah(l.tarif ?? 0)}` : d[key] ? "Kode layanan tidak ditemukan di master" : "Tidak ada biaya administrasi otomatis";
    })()}>
      <Select value={d[key]} onChange={(e) => g.set(key, e.target.value)} placeholder="— Tanpa biaya administrasi —">
        {admin?.map((a) => (
          <option key={a.id} value={a.kode}>
            {a.kode} — {a.nama}
          </option>
        ))}
        {d[key] && !admin?.some((a) => a.kode === d[key]) && <option value={d[key]}>{d[key]} (tidak ditemukan)</option>}
      </Select>
    </Field>
  );

  const depoPicker = (key: "depo_rj_id" | "depo_igd_id" | "depo_ri_id", label: string) => (
    <Field label={label}>
      <Combobox endpoint="/master/unit/options" params={{ jenis: "FARMASI" }} value={d[key]} onChange={(v) => g.set(key, (v as number) ?? null)} initialLabel={depoLabel(d[key])} placeholder="Pilih depo farmasi" />
    </Field>
  );

  const valid = Number.isInteger(Number(d.panjang_no_rm)) && Number(d.panjang_no_rm) >= 6 && Number(d.panjang_no_rm) <= 10 && /^\d{2}:\d{2}$/.test(d.batas_jam_rj);

  return (
    <div className="space-y-6">
      <SettingCard title="Rekam Medis & Pendaftaran" icon={<Cog />}>
        <FormGrid cols={3}>
          <Field label="Panjang No. RM" error={g.errors.panjang_no_rm} hint={`Contoh: ${contohRm}`}>
            {/* Kosong / tidak valid → NaN → gagal cek 6–10 sehingga tidak bisa disimpan. */}
            <AngkaInput bulat value={Number.isNaN(Number(d.panjang_no_rm)) ? "" : d.panjang_no_rm} onChange={(v) => g.set("panjang_no_rm", (v === "" ? NaN : v) as Sistem["panjang_no_rm"])} invalid={!(Number.isInteger(Number(d.panjang_no_rm)) && Number(d.panjang_no_rm) >= 6 && Number(d.panjang_no_rm) <= 10)} />
          </Field>
          <Field label="Batas jam pendaftaran RJ" error={g.errors.batas_jam_rj} hint="Setelah jam ini pendaftaran poli diarahkan ke hari berikutnya">
            <Input type="time" value={d.batas_jam_rj} onChange={(e) => g.set("batas_jam_rj", e.target.value.slice(0, 5))} />
          </Field>
          <div className="flex items-end pb-2">
            <Switch checked={d.wajib_nik} onChange={(v) => g.set("wajib_nik", v)} label="NIK wajib (WNI ≥ 1 tahun)" />
          </div>
        </FormGrid>
        <Alert tone="info" className="mt-4">
          Mengubah panjang No. RM hanya berlaku untuk pasien baru. No. RM lama tidak berubah.
        </Alert>
      </SettingCard>

      <SettingCard title="Persetujuan (Consent)" description="Pasien di bawah usia ini yang belum/tidak pernah menikah tidak dapat menandatangani sendiri — wajib orang tua/wali." icon={<Cog />}>
        <FormGrid cols={3}>
          <Field label="Usia dewasa penanda tangan" error={g.errors.usia_dewasa_consent} hint="18 = UU Perlindungan Anak (bukan anak, Permenkes 290/2008 Ps. 1) · 21 = KUHPerdata Ps. 330">
            <Select value={String(d.usia_dewasa_consent ?? 18)} onChange={(e) => g.set("usia_dewasa_consent", Number(e.target.value))} options={[18, 19, 20, 21].map((n) => ({ value: String(n), label: `${n} tahun` }))} />
          </Field>
        </FormGrid>
      </SettingCard>

      <SettingCard title="Biaya Administrasi Otomatis" description="Ditagihkan otomatis saat kunjungan didaftarkan. Tarif mengikuti master Layanan (kategori Administrasi)." icon={<ReceiptText />}>
        <FormGrid cols={3}>
          {adminSelect("layanan_admin_rj", "Rawat jalan")}
          {adminSelect("layanan_admin_igd", "Gawat darurat")}
          {adminSelect("layanan_admin_ri", "Rawat inap")}
        </FormGrid>
      </SettingCard>

      <SettingCard title="Depo Farmasi Default" description="Tempat stok obat dipotong untuk resep dari masing-masing jenis kunjungan." icon={<Pill />}>
        <FormGrid cols={3}>
          {depoPicker("depo_rj_id", "Resep rawat jalan")}
          {depoPicker("depo_igd_id", "Resep IGD")}
          {depoPicker("depo_ri_id", "Resep rawat inap")}
        </FormGrid>
      </SettingCard>

      <SaveBar dirty={g.dirty} saving={g.saving} onSave={() => (valid ? void g.save() : toast.error("Ada nilai yang belum benar — periksa kolom bertanda merah"))} onReset={g.reset} />
    </div>
  );
}
