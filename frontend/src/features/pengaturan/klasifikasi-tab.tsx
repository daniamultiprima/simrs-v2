"use client";

/**
 * KLASIFIKASI RS MODEL BARU (N2-19) — Permenkes 6/2026 & SE Dirjen Keslan HK.02.02/D/7066/2026:
 *  - kemampuan pelayanan per kelompok pelayanan (Dasar/Madya/Utama/Paripurna) → master Kompetensi Layanan;
 *  - keterangan kelas A–D khusus pengelompokan tarif JKN/INA-CBG (kode tarif E-Klaim turunan);
 *  - jenis RS (umum/khusus — RS khusus menyesuaikan s.d. 12-6-2028), pelayanan unggulan, penyelenggara/PMDN/PMA.
 */
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Award, ChevronRight, Landmark, Plus, Stethoscope, Trash2 } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { SaveBar, SettingCard } from "./setting-card";

type Unggulan = { nama: string; dasar: string; kompetensi_kelompok: string; keterangan: string };
type Klasifikasi = {
  penyelenggara: string; penanaman_modal: string; bentuk: string; jenis_rs: string; kekhususan: string; no_perizinan_berusaha: string;
  kelas_jkn: string; kelas_jkn_no_keterangan: string; kelas_jkn_tanggal: string; kelas_jkn_penerbit: string; pola_tarif_jkn: string; kode_tarif_eklaim: string;
  layanan_unggulan: Unggulan[]; rs_pendidikan: boolean; jenis_rs_pendidikan: string; no_penetapan_pendidikan: string; catatan: string;
};
type Respons = {
  klasifikasi: Klasifikasi;
  kemampuan_pelayanan: { jumlah: Record<string, number>; tertinggi: string | null; kelompok_berlaku: number; rows: { kelompok: string; tingkat: string; berlaku_sampai: string | null; aktif: number }[] };
  pola_tarif_efektif: string; kode_tarif_turunan: string | null; kode_tarif_efektif: { kode: string; sumber: string }; batas_penyesuaian_rs_khusus: string; kelas_lama: string | null; peringatan: string[];
};
const DASAR: Record<string, string> = { DISIPLIN_ILMU: "Disiplin ilmu", GOLONGAN_UMUR: "Golongan umur", ORGAN: "Organ", JENIS_PENYAKIT: "Jenis penyakit", LAINNYA: "Kekhususan lain" };
const SUMBER_TARIF: Record<string, string> = { KONSOL_INTEGRASI: "isian Konsol Integrasi E-Klaim", KLASIFIKASI_RS: "turunan klasifikasi RS", BAWAAN: "bawaan sistem (CS)" };
const KUNCI = ["pengaturan", "klasifikasi"];

export function KlasifikasiTab() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: KUNCI, queryFn: () => api.get<Respons>("/pengaturan/klasifikasi") });
  const [d, setD] = useState<Klasifikasi | null>(null);
  const [dasar, setDasar] = useState<Klasifikasi | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  // Draf awal dari server (sekali, saat render pertama data tiba); setelah simpan, draf & dasar = hasil server.
  if (data && !dasar) {
    setD(data.klasifikasi);
    setDasar(data.klasifikasi);
  }
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />;
  if (!d || !dasar) return <Spinner />;
  const dirty = JSON.stringify(d) !== JSON.stringify(dasar);
  const set = <F extends keyof Klasifikasi>(k: F, v: Klasifikasi[F]) => {
    setD({ ...d, [k]: v });
    setErrors((e) => {
      const rest = { ...e };
      delete rest[k as string];
      return rest;
    });
  };
  const simpan = async () => {
    if (d.layanan_unggulan.some((u) => !u.nama.trim())) return toast.error("Nama pelayanan unggulan wajib diisi");
    setSaving(true);
    try {
      const res = await api.put<Klasifikasi>("/pengaturan/klasifikasi_rs", { ...d, _dasar: dasar });
      setD(res);
      setDasar(res);
      setErrors({});
      await qc.invalidateQueries({ queryKey: KUNCI });
      await qc.invalidateQueries({ queryKey: ["pengaturan", "all"] });
      toast.success("Klasifikasi RS disimpan");
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const terbaru = (await refetch()).data?.klasifikasi;
        if (terbaru) setDasar(terbaru);
      }
      toastGagal(e, { setFields: setErrors });
    } finally {
      setSaving(false);
    }
  };
  const text = (k: keyof Klasifikasi, label: string, max: number, opts: { placeholder?: string; type?: string; span?: boolean } = {}) => (
    <Field label={label} error={errors[k]} className={opts.span ? "sm:col-span-2" : undefined}>
      <Input type={opts.type} value={String(d[k] ?? "")} maxLength={max} placeholder={opts.placeholder} onChange={(e) => set(k, e.target.value as never)} invalid={Boolean(errors[k])} />
    </Field>
  );
  const kp = data.kemampuan_pelayanan;
  return (
    <div className="space-y-6">
      {data.peringatan.length > 0 && <Alert tone="warning" title="Perlu dilengkapi"><ul className="list-disc space-y-1 pl-5">{data.peringatan.map((p) => <li key={p}>{p}</li>)}</ul></Alert>}
      <SettingCard
        title="Kemampuan pelayanan (Permenkes 6/2026 Ps. 12)"
        description="Klasifikasi ditetapkan PER KELOMPOK PELAYANAN: Dasar · Madya · Utama · Paripurna. Dipakai untuk rujukan berbasis kompetensi."
        icon={<Award />}
        actions={can("master.kelola") && <Link href="/master/kompetensi-layanan" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">Kelola <ChevronRight className="size-3.5" /></Link>}
      >
        <div className="flex flex-wrap gap-2 text-sm">
          {["PARIPURNA", "UTAMA", "MADYA", "DASAR"].map((t) => <Badge key={t} tone={kp.jumlah[t] ? "primary" : "neutral"}>{t[0]}{t.slice(1).toLowerCase()}: {kp.jumlah[t] ?? 0} kelompok</Badge>)}
        </div>
        <p className="mt-2 text-sm text-muted">{kp.kelompok_berlaku ? `${kp.kelompok_berlaku} kelompok pelayanan berlaku; tertinggi ${kp.tertinggi?.toLowerCase()}.` : "Belum ada kelompok pelayanan yang berlaku."}</p>
      </SettingCard>

      <SettingCard title="Kelas RS untuk tarif JKN (INA-CBG)" description="SE Dirjen Keslan 7066/2026: keterangan kelas A–D dalam dokumen tersendiri (terpisah dari Perizinan Berusaha OSS), dipakai pengelompokan tarif INA-CBG sampai ada ketentuan baru." icon={<Landmark />}>
        <FormGrid cols={2}>
          <Field label="Kelas JKN" error={errors.kelas_jkn}><Select value={d.kelas_jkn} onChange={(e) => set("kelas_jkn", e.target.value)} placeholder="Belum ditetapkan" options={[{ value: "A", label: "Kelas A" }, { value: "B", label: "Kelas B" }, { value: "C", label: "Kelas C" }, { value: "D", label: "Kelas D" }, { value: "D_PRATAMA", label: "Kelas D Pratama" }]} /></Field>
          {text("kelas_jkn_no_keterangan", "No. dokumen keterangan kelas", 80)}
          {text("kelas_jkn_tanggal", "Tanggal keterangan", 10, { type: "date" })}
          {text("kelas_jkn_penerbit", "Penerbit (sesuai kewenangan perizinan)", 150)}
          <Field label="Pola tarif" hint={`Kosong = menurut penyelenggara (${data.pola_tarif_efektif.toLowerCase()})`}><Select value={d.pola_tarif_jkn} onChange={(e) => set("pola_tarif_jkn", e.target.value)} placeholder="Otomatis" options={[{ value: "PEMERINTAH", label: "Pemerintah (P)" }, { value: "SWASTA", label: "Swasta (S)" }]} /></Field>
          {text("kode_tarif_eklaim", "Kode tarif E-Klaim khusus (opsional)", 10, { placeholder: "mis. RSCM / RSJP" })}
        </FormGrid>
        <p className="mt-3 text-sm text-muted">Kode tarif turunan: <b>{data.kode_tarif_turunan ?? "-"}</b> · dipakai saat klaim: <b>{data.kode_tarif_efektif.kode}</b> ({SUMBER_TARIF[data.kode_tarif_efektif.sumber]}).{data.kelas_lama ? ` Isian kelas lama di Identitas RS: ${data.kelas_lama}.` : ""}</p>
      </SettingCard>

      <SettingCard title="Jenis, penyelenggara & perizinan" description="Permenkes 6/2026 Ps. 2–4 & 10." icon={<Landmark />}>
        <FormGrid cols={2}>
          <Field label="Penyelenggara"><Select value={d.penyelenggara} onChange={(e) => set("penyelenggara", e.target.value)} options={[{ value: "PEMERINTAH_PUSAT", label: "Pemerintah Pusat" }, { value: "PEMERINTAH_DAERAH", label: "Pemerintah Daerah" }, { value: "MASYARAKAT", label: "Masyarakat (badan hukum)" }]} /></Field>
          <Field label="Penanaman modal" hint="Hanya untuk RS masyarakat" error={errors.penanaman_modal}><Select value={d.penanaman_modal} onChange={(e) => set("penanaman_modal", e.target.value)} placeholder="-" options={[{ value: "PMDN", label: "PMDN" }, { value: "PMA", label: "PMA" }]} /></Field>
          <Field label="Bentuk"><Select value={d.bentuk} onChange={(e) => set("bentuk", e.target.value)} options={[{ value: "STATIS", label: "Statis" }, { value: "BERGERAK", label: "Bergerak" }, { value: "LAPANGAN", label: "Lapangan" }]} /></Field>
          <Field label="Jenis RS" hint={d.jenis_rs === "KHUSUS" ? `RS khusus menyesuaikan paling lambat ${data.batas_penyesuaian_rs_khusus}` : undefined}><Select value={d.jenis_rs} onChange={(e) => set("jenis_rs", e.target.value)} options={[{ value: "UMUM", label: "Rumah Sakit Umum" }, { value: "KHUSUS", label: "Rumah Sakit Khusus (masa transisi)" }]} /></Field>
          {d.jenis_rs === "KHUSUS" && text("kekhususan", "Kekhususan", 120, { placeholder: "mis. Ibu dan Anak" })}
          {text("no_perizinan_berusaha", "No. Perizinan Berusaha (OSS)", 80)}
          <div className="flex items-end pb-2"><Checkbox label="RS Pendidikan" checked={d.rs_pendidikan} onChange={(e) => set("rs_pendidikan", e.target.checked)} /></div>
          {d.rs_pendidikan && <Field label="Jenis RS pendidikan"><Select value={d.jenis_rs_pendidikan} onChange={(e) => set("jenis_rs_pendidikan", e.target.value)} placeholder="Pilih" options={[{ value: "UTAMA", label: "Utama" }, { value: "AFILIASI", label: "Afiliasi" }, { value: "SATELIT", label: "Satelit" }]} /></Field>}
          {d.rs_pendidikan && text("no_penetapan_pendidikan", "No. penetapan RS pendidikan", 80)}
          {text("catatan", "Catatan transisi", 500, { span: true })}
        </FormGrid>
      </SettingCard>

      <SettingCard title="Pelayanan unggulan" description="Bekas kekhususan RS khusus / layanan unggulan berdasarkan disiplin ilmu, golongan umur, organ, jenis penyakit (SE 7066/2026)." icon={<Stethoscope />} actions={<Button size="sm" variant="outline" icon={<Plus />} disabled={d.layanan_unggulan.length >= 30} onClick={() => set("layanan_unggulan", [...d.layanan_unggulan, { nama: "", dasar: "DISIPLIN_ILMU", kompetensi_kelompok: "", keterangan: "" }])}>Unggulan</Button>}>
        {d.layanan_unggulan.length === 0 ? <p className="text-sm text-muted">Belum ada pelayanan unggulan.</p> : (
          <div className="space-y-3">
            {d.layanan_unggulan.map((u, i) => {
              const ubah = (v: Partial<Unggulan>) => set("layanan_unggulan", d.layanan_unggulan.map((x, j) => (j === i ? { ...x, ...v } : x)));
              return (
                <div key={i} className="grid gap-2 sm:grid-cols-[1fr_11rem_1fr_auto]">
                  <Input aria-label="Nama pelayanan unggulan" placeholder="Nama pelayanan unggulan" value={u.nama} maxLength={150} onChange={(e) => ubah({ nama: e.target.value })} />
                  <Select aria-label="Dasar" value={u.dasar} onChange={(e) => ubah({ dasar: e.target.value })} options={Object.entries(DASAR).map(([value, label]) => ({ value, label }))} />
                  <Select aria-label="Kelompok kompetensi" value={u.kompetensi_kelompok} onChange={(e) => ubah({ kompetensi_kelompok: e.target.value })} placeholder="Kelompok kompetensi (opsional)" options={kp.rows.map((r) => ({ value: r.kelompok, label: `${r.kelompok} (${r.tingkat.toLowerCase()})` }))} />
                  <Button variant="danger-ghost" aria-label="Hapus" icon={<Trash2 />} onClick={() => set("layanan_unggulan", d.layanan_unggulan.filter((_, j) => j !== i))} />
                </div>
              );
            })}
          </div>
        )}
      </SettingCard>

      <SaveBar dirty={dirty} saving={saving} onSave={simpan} onReset={() => { setD(dasar); setErrors({}); }} />
    </div>
  );
}
