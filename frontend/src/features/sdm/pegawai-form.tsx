"use client";

/**
 * FORM PEGAWAI (tambah & ubah) — panel samping.
 * Error dari server (mis. NIP/NIK ganda) tampil tepat di field-nya.
 */
import { toInputDate } from "@/lib/format";
import { useState } from "react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { RefSelect } from "@/components/shared/ref-select";
import { useQueryClient } from "@tanstack/react-query";
import type { Pegawai } from "./api";
import { PTKP_OPSI, STATUS_KEPEGAWAIAN } from "./labels";
import { NikInfo, NikInput, NoBpjsInput, NpwpInput, TanggalInput, TeleponInput } from "@/components/ui/standar-input";
import { formatNip, parseNip } from "@/lib/standar";

/** NIP disimpan tanpa spasi & huruf besar ("19800101 200501 1 001" = "198001012005011001") — kunci pencocokan presensi/impor. */
const normalNipPegawai = (v: unknown) => String(v ?? "").toUpperCase().replace(/\s+/g, "");

/** Petunjuk NIP: 18 digit angka = pola NIP ASN (Perka BKN 22/2007) → tampilkan bentuk baku / galat strukturnya. */
function petunjukNip(v: unknown): string {
  const n = normalNipPegawai(v);
  if (!/^\d{18}$/.test(n)) return "Huruf/angka; spasi dibuang saat disimpan. NIP ASN 18 digit diperiksa strukturnya.";
  const info = parseNip(n);
  return info.valid ? `NIP ASN: ${formatNip(n)} · lahir ${info.tanggal_lahir} · TMT ${info.tmt}` : `Pola NIP ASN 18 digit, tetapi ${info.pesan?.toLowerCase()} — periksa kembali (NIP internal non-ASN boleh diabaikan)`;
}

type V = Record<string, string | number | boolean | null>;

const KOSONG: V = {
  nip: "", nik: "", nama: "", gelar_depan: "", gelar_belakang: "", jenis_kelamin: "", tempat_lahir: "", tanggal_lahir: "",
  agama: "", status_kawin: "", ptkp: "TK/0", npwp: "", no_hp: "", email: "", alamat: "",
  bank_nama: "", bank_rekening: "", bank_atas_nama: "", no_bpjs_kes: "", no_bpjs_tk: "",
  ikut_bpjs_kes: true, ikut_bpjs_tk: true, ikut_jp: true,
  status_kepegawaian: "KONTRAK", tanggal_masuk: toInputDate(),
  unit_id: null, jabatan_id: null, grade_id: null, atasan_pegawai_id: null, nakes_id: null, pengguna_id: null, aktif: true,
  no_sk: "", tanggal_efektif: "",
};

/** Nilai awal form dari data pegawai (mode ubah) atau kosong (mode tambah). */
function nilaiAwal(pegawai?: Pegawai | null): V {
  if (!pegawai) return { ...KOSONG };
  const next: V = { ...KOSONG };
  for (const k of Object.keys(KOSONG)) {
    const raw = (pegawai as unknown as Record<string, unknown>)[k];
    if (raw !== undefined) next[k] = typeof KOSONG[k] === "boolean" ? Boolean(raw) : (raw as V[string]) ?? (KOSONG[k] === null ? null : "");
  }
  next.bank_rekening = ""; // daftar menyamarkan rekening; kosong = tidak diubah
  next.no_sk = "";
  next.tanggal_efektif = "";
  return next;
}

type FormProps = { open: boolean; onOpenChange: (o: boolean) => void; pegawai?: Pegawai | null; onSaved?: (p: Pegawai) => void };

/** Form di-mount ulang setiap dibuka (key) agar selalu mulai dari data terbaru. */
export function PegawaiForm(props: FormProps) {
  if (!props.open) return null;
  return <PegawaiFormIsi key={props.pegawai?.id ?? "baru"} {...props} />;
}

function PegawaiFormIsi({ open, onOpenChange, pegawai, onSaved }: FormProps) {
  const qc = useQueryClient();
  const [v, setV] = useState<V>(() => nilaiAwal(pegawai));
  const [err, setErr] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const set = (k: string, val: V[string]) => setV((s) => ({ ...s, [k]: val }));
  const text = (k: string) => ({ value: String(v[k] ?? ""), onChange: (e: { target: { value: string } }) => set(k, e.target.value), invalid: Boolean(err[k]) });
  /** Untuk input berstandar (lib/standar): NIK, NPWP, telepon, tanggal — onChange menerima nilai langsung. */
  const std = (k: string) => ({ value: String(v[k] ?? ""), onChange: (val: string) => set(k, val), invalid: Boolean(err[k]) });

  const simpan = async () => {
    setSaving(true);
    setErr({});
    // String kosong → null; rekening kosong saat ubah = jangan kirim.
    const body: V = {};
    for (const [k, val] of Object.entries(v)) {
      if (pegawai && k === "bank_rekening" && val === "") continue;
      if (!pegawai && (k === "no_sk" || k === "tanggal_efektif")) continue;
      body[k] = val === "" ? null : val;
    }
    if (typeof body.nip === "string") body.nip = normalNipPegawai(body.nip) || null;
    try {
      const saved = pegawai ? await api.patch<Pegawai>(`/sdm/pegawai/${pegawai.id}`, body) : await api.post<Pegawai>("/sdm/pegawai", body);
      toast.success(pegawai ? "Data pegawai diperbarui" : "Pegawai ditambahkan");
      qc.invalidateQueries({ queryKey: ["sdm"] });
      onOpenChange(false);
      onSaved?.(saved);
    } catch (e) {
      // Galat non-ApiError (mis. jaringan) sebelumnya tertelan tanpa toast.
      if (e instanceof ApiError && !e.fields) {
        if (/NIP/i.test(e.message)) setErr({ nip: e.message });
        else if (/NIK/i.test(e.message)) setErr({ nik: e.message });
      }
      toastGagal(e, { setFields: setErr });
    } finally {
      setSaving(false);
    }
  };

  const ubahJabatan = pegawai && (v.unit_id !== pegawai.unit_id || v.jabatan_id !== pegawai.jabatan_id || v.grade_id !== pegawai.grade_id || v.status_kepegawaian !== pegawai.status_kepegawaian);

  return (
    <Drawer
      onSubmit={simpan}
      open={open}
      onOpenChange={onOpenChange}
      dismissable={false}
      width="max-w-3xl"
      title={pegawai ? `Ubah Pegawai — ${pegawai.nip}` : "Tambah Pegawai"}
      description={pegawai ? pegawai.nama_lengkap : "Perubahan unit, jabatan, grade, atau status tercatat otomatis di riwayat."}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button type="submit" loading={saving}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-8">
        <FormSection title="Identitas">
          <FormGrid cols={3}>
            <Field label="NIP internal" required error={err.nip} hint={petunjukNip(v.nip)}><Input {...text("nip")} autoComplete="off" /></Field>
            <Field label="NIK" error={err.nik} hint="16 digit">
              <NikInput {...std("nik")} />
              <NikInfo nik={String(v.nik ?? "")} tanggalLahir={String(v.tanggal_lahir ?? "")} jenisKelamin={String(v.jenis_kelamin ?? "")} cekServer={false} />
            </Field>
            <Field label="Jenis kelamin" required error={err.jenis_kelamin}>
              <Select value={String(v.jenis_kelamin)} onChange={(e) => set("jenis_kelamin", e.target.value)} placeholder="— Pilih —" options={[{ value: "L", label: "Laki-laki" }, { value: "P", label: "Perempuan" }]} invalid={Boolean(err.jenis_kelamin)} />
            </Field>
            <Field label="Gelar depan"><Input {...text("gelar_depan")} placeholder="dr." /></Field>
            <Field label="Nama (tanpa gelar)" required error={err.nama}><Input {...text("nama")} /></Field>
            <Field label="Gelar belakang"><Input {...text("gelar_belakang")} placeholder="S.Kep., Ns." /></Field>
            <Field label="Tempat lahir"><Input {...text("tempat_lahir")} /></Field>
            <Field label="Tanggal lahir" error={err.tanggal_lahir}><TanggalInput {...std("tanggal_lahir")} /></Field>
            <Field label="Agama"><RefSelect kategori="AGAMA" value={String(v.agama ?? "")} onChange={(e) => set("agama", e.target.value)} /></Field>
            <Field label="No. HP" error={err.no_hp}><TeleponInput {...std("no_hp")} /></Field>
            <Field label="Email" error={err.email}><Input type="email" {...text("email")} /></Field>
          </FormGrid>
          <Field label="Alamat"><Textarea rows={2} {...text("alamat")} /></Field>
        </FormSection>

        <FormSection title="Kepegawaian">
          <FormGrid cols={3}>
            <Field label="Status" required>
              <Select value={String(v.status_kepegawaian)} onChange={(e) => set("status_kepegawaian", e.target.value)} options={Object.entries(STATUS_KEPEGAWAIAN).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Tanggal masuk" required error={err.tanggal_masuk}><Input type="date" {...text("tanggal_masuk")} /></Field>
            <Field label="Unit kerja"><Combobox endpoint="/master/unit/options" value={(v.unit_id as number) ?? null} initialLabel={pegawai?.unit_nama ?? undefined} onChange={(x) => set("unit_id", x)} /></Field>
            <Field label="Jabatan"><Combobox endpoint="/sdm/master/jabatan/options" value={(v.jabatan_id as number) ?? null} initialLabel={pegawai?.jabatan_nama ?? undefined} onChange={(x) => set("jabatan_id", x)} /></Field>
            <Field label="Grade gaji"><Combobox endpoint="/sdm/master/grade/options" value={(v.grade_id as number) ?? null} initialLabel={pegawai?.grade_nama ?? undefined} onChange={(x) => set("grade_id", x)} /></Field>
            <Field label="Atasan langsung" hint="Dipakai untuk persetujuan cuti/lembur" error={err.atasan_pegawai_id}>
              <Combobox endpoint="/sdm/pegawai/options" value={(v.atasan_pegawai_id as number) ?? null} initialLabel={pegawai?.atasan_nama ?? undefined} onChange={(x) => set("atasan_pegawai_id", x)} />
            </Field>
            <Field label="Data tenaga kesehatan" hint="Untuk dokter/perawat (jasa pelayanan, SIP)"><Combobox endpoint="/master/nakes/options" value={(v.nakes_id as number) ?? null} initialLabel={pegawai?.nakes_nama ?? undefined} onChange={(x) => set("nakes_id", x)} /></Field>
            <Field label="Akun pengguna" hint="Untuk layanan mandiri pegawai"><Combobox endpoint="/pengguna/options" value={(v.pengguna_id as number) ?? null} initialLabel={pegawai?.pengguna_username ?? undefined} onChange={(x) => set("pengguna_id", x)} /></Field>
          </FormGrid>
          {ubahJabatan && (
            <FormGrid cols={2} className="rounded-xl border border-dashed border-border-strong p-4">
              <Field label="No. SK perubahan (opsional)"><Input {...text("no_sk")} /></Field>
              <Field label="Tanggal efektif"><Input type="date" {...text("tanggal_efektif")} /></Field>
            </FormGrid>
          )}
        </FormSection>

        <FormSection title="Pajak, BPJS & rekening gaji">
          <FormGrid cols={3}>
            <Field label="Status PTKP" hint="Menentukan kategori TER PPh 21">
              <Select value={String(v.ptkp)} onChange={(e) => set("ptkp", e.target.value)} options={PTKP_OPSI} />
            </Field>
            <Field label="NPWP" error={err.npwp} hint="16 digit — orang pribadi: NIK (PMK 112/2022)"><NpwpInput {...std("npwp")} /></Field>
            <Field label="No. BPJS Kesehatan" error={err.no_bpjs_kes}><NoBpjsInput {...std("no_bpjs_kes")} /></Field>
            <Field label="No. BPJS Ketenagakerjaan"><Input {...text("no_bpjs_tk")} /></Field>
            <Field label="Bank"><Input {...text("bank_nama")} placeholder="mis. BSI, BRI, Mandiri" /></Field>
            <Field label="No. rekening" error={err.bank_rekening} hint={pegawai ? "Kosongkan bila tidak diubah" : undefined}><Input {...text("bank_rekening")} inputMode="numeric" /></Field>
            <Field label="Atas nama rekening"><Input {...text("bank_atas_nama")} /></Field>
          </FormGrid>
          <div className="flex flex-wrap gap-6">
            <Switch checked={Boolean(v.ikut_bpjs_kes)} onChange={(x) => set("ikut_bpjs_kes", x)} label="Ikut BPJS Kesehatan" />
            <Switch checked={Boolean(v.ikut_bpjs_tk)} onChange={(x) => set("ikut_bpjs_tk", x)} label="Ikut BPJS Ketenagakerjaan" />
            <Switch checked={Boolean(v.ikut_jp)} onChange={(x) => set("ikut_jp", x)} label="Ikut Jaminan Pensiun" />
          </div>
        </FormSection>
      </div>
    </Drawer>
  );
}
