"use client";

/**
 * FORM PASIEN (tambah & ubah) dalam panel samping.
 *
 * Variabel mengikuti KMK HK.01.07/MENKES/1423/2022 (Pedoman Variabel & Meta Data
 * RME — Lembar Identitas). KMK tersebut adalah kamus data yang wajib DIDUKUNG
 * sistem, bukan kewajiban mengisi semuanya di loket. Karena itu form bertahap:
 *
 *  1. DATA WAJIB (selalu terlihat) — nama, jenis kelamin, tanggal lahir, NIK
 *     (WNI ≥ 1 th) / paspor-KITAS (WNA), + kontak & penjamin yang dipakai alur.
 *  2. ALAMAT sesuai identitas, + domisili bila berbeda (default: sama).
 *  3. DATA SOSIAL & KELUARGA — dilipat, boleh dilengkapi belakangan.
 *
 *  - Bayi < 1 tahun tanpa NIK → nama ibu kandung wajib (identifikasi bayi).
 *  - Error dari server (mis. NIK duplikat) tampil tepat di field-nya.
 *  - "Simpan & Daftarkan Kunjungan" untuk alur pendaftaran yang cepat.
 */
import { useEffect, useRef, useState } from "react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import type { Pasien } from "@/lib/types";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { CollapsibleSection, Field, FormGrid, FormSection } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { RefSelect } from "@/components/shared/ref-select";
import { WilayahSelect } from "@/components/shared/wilayah-select";
import { useSavePasien } from "./api";
import { CekPesertaBpjs } from "@/features/bpjs/cek-peserta";
import { VerifikasiDukcapil } from "./verifikasi-dukcapil";
// N3-12: isi otomatis dari KTP-el / QR IKD & verifikasi wajah Dukcapil.
import { BacaIdentitas } from "@/features/dukcapil/baca-identitas";
import { VerifikasiWajahTombol } from "@/features/dukcapil/verifikasi-wajah";
// Standar data (docs/STANDAR-DATA.md): NIK, telepon E.164, RT/RW 3 digit, ISO 3166 / BCP 47, tanggal DD/MM/YYYY.
import { zf } from "@/lib/standar/form";
import { cekNik, hariIni, namaNegara } from "@/lib/standar";
import { BahasaInput, KodePosInput, NegaraCombobox, NikInfo, NikInput, NoBpjsInput, RtRwInput, TanggalInput, TeleponInput } from "@/components/ui/standar-input";

const opt = z.string().trim().optional().or(z.literal(""));

/** Umur dalam tahun penuh dari tanggal lahir (YYYY-MM-DD). */
function umurTahun(tgl: string) {
  const d = new Date(tgl);
  if (Number.isNaN(d.getTime())) return null;
  const n = new Date();
  let u = n.getFullYear() - d.getFullYear();
  if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) u--;
  return u;
}

/**
 * `nikLama`: NIK tersimpan saat mengubah pasien. Sama dengan backend (PATCH memakai zs.nikLonggar):
 * NIK lama yang strukturnya tidak standar (data migrasi) tetap boleh dipertahankan agar field lain
 * bisa diubah; NIK BARU / yang diganti wajib lolos validasi struktur Dukcapil.
 */
const buatSchema = (nikLama: () => string | null, kontakNikLama: () => string[] = () => []) => z
  .object({
    // Struktur NIK divalidasi (provinsi, tgl lahir, urut); ketidakcocokan dgn tgl lahir/JK = peringatan saja.
    nik: z.string().optional().superRefine((v, ctx) => {
      const s = (v ?? "").trim();
      if (!s || s === nikLama()) return;
      const pesan = cekNik(s);
      if (pesan) ctx.addIssue({ code: "custom", message: pesan });
    }),
    jenis_identitas_lain: z.enum(["", "PASPOR", "KITAS", "KITAP", "LAINNYA"]).optional(),
    no_identitas_lain: zf.noIdentitasLain(),
    no_bpjs: zf.noBpjs(),
    nama: zf.nama({ wajib: true }),
    jenis_kelamin: z.enum(["L", "P"], { error: "Pilih jenis kelamin" }),
    tempat_lahir: opt,
    tanggal_lahir: zf.tanggalLahir({ wajib: true }),
    golongan_darah: z.enum(["A", "B", "AB", "O", "-"]),
    rhesus: z.enum(["+", "-", "?"]),
    agama: opt,
    pendidikan: opt,
    pekerjaan: opt,
    status_kawin: opt,
    suku: opt,
    bahasa: opt,
    kewarganegaraan: z.string().trim().min(1, "Pilih negara asal"),
    /** ISO 3166-1 alpha-2 */
    kewarganegaraan_kode: z.string().nullable().optional(),
    nama_ibu: zf.nama(),
    no_hp: zf.telepon(),
    telepon_rumah: zf.telepon(),
    email: zf.email(),
    alamat: opt,
    rt: zf.rtRw(),
    rw: zf.rtRw(),
    kelurahan_kode: z.string().nullable().optional(),
    kode_pos: zf.kodePos(),
    domisili_sama: z.boolean(),
    alamat_domisili: opt,
    rt_domisili: zf.rtRw(),
    rw_domisili: zf.rtRw(),
    kelurahan_domisili_kode: z.string().nullable().optional(),
    kode_pos_domisili: zf.kodePos(),
    alergi: opt,
    penjamin_id: z.number().nullable().optional(),
    catatan: opt,
    kontak: z.array(
      z.object({
        nama: z.string().trim().min(1, "Nama wajib diisi"),
        hubungan: z.string().min(1, "Pilih hubungan"),
        // NIK keluarga — wajib untuk NIK IBU bayi tanpa NIK (SATUSEHAT mencari/mendaftarkan bayi lewat `nik-ibu`).
        nik: z.string().optional(),
        no_hp: zf.telepon(),
        alamat: opt,
        is_penanggung: z.boolean(),
      }),
    ),
  })
  .superRefine((v, ctx) => {
    const wna = v.kewarganegaraan !== "Indonesia";
    // WNA tanpa NIK wajib paspor / KITAS (KMK 1423/2022 I.1.d).
    if (wna && !v.nik && !v.no_identitas_lain) ctx.addIssue({ code: "custom", path: ["no_identitas_lain"], message: "Wajib untuk WNA (paspor / KITAS)" });
    if (wna && v.no_identitas_lain && !v.jenis_identitas_lain) ctx.addIssue({ code: "custom", path: ["jenis_identitas_lain"], message: "Pilih jenis identitas" });
    // Bayi < 1 tahun tanpa NIK: identifikasi lewat nama ibu kandung.
    const u = umurTahun(v.tanggal_lahir);
    if (u !== null && u < 1 && !v.nik && !v.nama_ibu) ctx.addIssue({ code: "custom", path: ["nama_ibu"], message: "Wajib untuk bayi tanpa NIK" });
    // NIK keluarga: struktur dicek bila diisi BARU/diubah (NIK lama data migrasi tetap boleh dipertahankan).
    v.kontak.forEach((k, i) => {
      const s = (k.nik ?? "").trim();
      if (!s || kontakNikLama().includes(s)) return;
      const pesan = cekNik(s);
      if (pesan) ctx.addIssue({ code: "custom", path: ["kontak", i, "nik"], message: pesan });
    });
  });
type Values = z.infer<ReturnType<typeof buatSchema>>;

const EMPTY: Values = {
  nik: "", jenis_identitas_lain: "", no_identitas_lain: "", no_bpjs: "", nama: "", jenis_kelamin: undefined as unknown as "L", tempat_lahir: "", tanggal_lahir: "",
  golongan_darah: "-", rhesus: "?", agama: "", pendidikan: "", pekerjaan: "", status_kawin: "", suku: "", bahasa: "", kewarganegaraan: "Indonesia", kewarganegaraan_kode: "ID", nama_ibu: "",
  no_hp: "", telepon_rumah: "", email: "", alamat: "", rt: "", rw: "", kelurahan_kode: null, kode_pos: "",
  domisili_sama: true, alamat_domisili: "", rt_domisili: "", rw_domisili: "", kelurahan_domisili_kode: null, kode_pos_domisili: "",
  alergi: "", penjamin_id: null, catatan: "", kontak: [],
};

/** Ubah data pasien dari server menjadi nilai form (null → ""). */
function toValues(p: Pasien): Values {
  const v = { ...EMPTY };
  for (const key of Object.keys(EMPTY) as (keyof Values)[]) {
    if (key === "kontak") continue;
    const raw = (p as unknown as Record<string, unknown>)[key];
    (v as Record<string, unknown>)[key] = raw ?? (EMPTY as Record<string, unknown>)[key];
  }
  v.domisili_sama = p.domisili_sama === undefined ? true : Boolean(p.domisili_sama);
  v.kontak = (p.kontak ?? []).map((k) => ({ nama: k.nama, hubungan: k.hubungan, nik: k.nik ?? "", no_hp: k.no_hp ?? "", alamat: k.alamat ?? "", is_penanggung: Boolean(k.is_penanggung) }));
  return v;
}

const SOSIAL: (keyof Values)[] = ["agama", "pendidikan", "pekerjaan", "status_kawin", "suku", "bahasa", "nama_ibu", "telepon_rumah", "email"];

export function PasienForm({
  open,
  onOpenChange,
  pasien,
  onSaved,
  defaults,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  pasien?: Pasien | null;
  onSaved?: (p: Pasien, opts: { lanjutDaftar: boolean }) => void;
  /** Nilai awal (mis. dari hasil cek BPJS: nama, NIK, tgl lahir). */
  defaults?: Partial<Values>;
}) {
  const save = useSavePasien();
  const nikLamaRef = useRef<string | null>(null);
  const kontakNikLamaRef = useRef<string[]>([]);
  const [schema] = useState(() => buatSchema(() => nikLamaRef.current, () => kontakNikLamaRef.current));
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const { register, handleSubmit, formState, reset, setError, clearErrors, watch, setValue, control } = form;
  const kontak = useFieldArray({ control, name: "kontak" });
  const errors = formState.errors;

  useEffect(() => {
    if (!open) return;
    nikLamaRef.current = pasien?.nik ?? null;
    kontakNikLamaRef.current = (pasien?.kontak ?? []).map((k) => k.nik ?? "").filter(Boolean);
    reset(pasien ? toValues(pasien) : { ...EMPTY, ...defaults });
  }, [open, pasien, defaults, reset]);

  const kewarganegaraan = watch("kewarganegaraan");
  const wna = kewarganegaraan !== "Indonesia";
  const domisiliSama = watch("domisili_sama");
  const tglLahir = watch("tanggal_lahir");
  const umur = tglLahir ? umurTahun(tglLahir) : null;
  const terisiSosial = SOSIAL.filter((k) => Boolean(watch(k))).length;
  const sosialError = SOSIAL.some((k) => errors[k]);

  const submit = (lanjutDaftar: boolean) =>
    handleSubmit(async (values) => {
      // Kirim string kosong sebagai null agar backend menyimpan NULL, bukan "".
      const payload = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v === "" ? null : v]));
      if (values.domisili_sama) {
        for (const k of ["alamat_domisili", "rt_domisili", "rw_domisili", "kelurahan_domisili_kode", "kode_pos_domisili"]) payload[k] = null;
      }
      if (!wna) Object.assign(payload, { jenis_identitas_lain: null, no_identitas_lain: null });
      // NIK keluarga lama yang strukturnya tidak standar (data migrasi) tidak dikirim ulang → server
      // mempertahankannya (cocok nama + hubungan) tanpa menolak simpan; NIK kosong → null.
      (payload as Record<string, unknown>).kontak = values.kontak.map((k) => {
        const nik = (k.nik ?? "").trim();
        if (nik && kontakNikLamaRef.current.includes(nik) && cekNik(nik)) {
          const lain: Partial<typeof k> = { ...k };
          delete lain.nik;
          return lain;
        }
        return { ...k, nik: nik || null };
      });
      try {
        const saved = await save.mutateAsync({ id: pasien?.id, data: payload as Partial<Pasien> });
        toast.success(pasien ? "Data pasien diperbarui" : `Pasien terdaftar — No. RM ${saved.no_rm}`);
        // Peringatan standar data dari server (tidak memblokir), mis. NIK tidak cocok tgl lahir/JK/wilayah.
        const peringatan = (saved as Pasien & { peringatan_standar?: string[] }).peringatan_standar ?? [];
        if (peringatan.length) toast.warning(`Periksa kembali: ${peringatan.join(" · ")}`, { duration: 10_000 });
        onOpenChange(false);
        onSaved?.(saved, { lanjutDaftar });
      } catch (e) {
        if (e instanceof ApiError) {
          // Tampilkan error server di field terkait.
          if (e.fields) for (const [f, msg] of Object.entries(e.fields)) setError(f as keyof Values, { message: msg });
          else if (/NIK/i.test(e.message)) setError("nik", { message: e.message });
          else if (/BPJS/i.test(e.message)) setError("no_bpjs", { message: e.message });
          else if (/paspor|KITAS/i.test(e.message)) setError("no_identitas_lain", { message: e.message });
          toastGagal(e);
        } else toast.error("Gagal menyimpan");
      }
    }, (errs) => {
      // Jaring pengaman: galat validasi di field yang sedang tersembunyi (bagian terlipat) tetap
      // diberitahukan — sebelumnya tombol Simpan tampak tidak bereaksi sama sekali.
      const pertama = Object.entries(errs)[0];
      if (!pertama) return;
      const [f, e] = pertama as [string, { message?: string } | Array<Record<string, { message?: string }>>];
      const pesan = Array.isArray(e) ? Object.values(e.find(Boolean) ?? {})[0]?.message : e?.message;
      toast.error(`Periksa kembali isian${pesan ? `: ${pesan}` : ""}`, { id: `pasien-form-${f}` });
    });

  /** Field domisili tidak dikirim bila "sama dengan identitas" → kosongkan agar galatnya tidak memblokir simpan. */
  const DOMISILI = ["alamat_domisili", "rt_domisili", "rw_domisili", "kode_pos_domisili"] as const;

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissable={false}
      width="max-w-3xl"
      title={pasien ? `Ubah Data Pasien — ${pasien.no_rm}` : "Pendaftaran Pasien Baru"}
      description={pasien ? pasien.nama : "Isi data bertanda * — sisanya boleh dilengkapi belakangan. No. RM dibuat otomatis."}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          {!pasien && onSaved && (
            <Button variant="secondary" loading={formState.isSubmitting} onClick={submit(true)}>
              Simpan & Daftarkan Kunjungan
            </Button>
          )}
          <Button loading={formState.isSubmitting} onClick={submit(false)}>
            Simpan
          </Button>
        </>
      }
    >
      <form
        className="space-y-8"
        onSubmit={(e) => {
          // Enter berulang saat sedang menyimpan tidak boleh mengirim ganda.
          if (formState.isSubmitting) return e.preventDefault();
          return submit(false)(e);
        }}
        noValidate
      >
        {/* Tombol Simpan ada di footer drawer (di luar <form>) — tanpa tombol submit di dalam form,
            Enter di kolom isian tidak mengirim apa pun. Tombol tersembunyi ini menjadi tombol bawaan form. */}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
        {/* ---------------- 1. DATA WAJIB ---------------- */}
        <FormSection title="Identitas Pasien" description="Sesuai KTP / KK / akta lahir / paspor.">
          <FormGrid cols={2}>
            <Field label="Kewarganegaraan" required className={wna ? undefined : "sm:col-span-2"}>
              <div className="flex gap-2 sm:max-w-[calc(50%-0.5rem)] sm:[&>button]:min-w-0">
                {[
                  { v: false, label: "WNI" },
                  { v: true, label: "WNA" },
                ].map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    aria-pressed={wna === o.v}
                    onClick={() => {
                      if (o.v === wna) return;
                      setValue("kewarganegaraan", o.v ? "" : "Indonesia", { shouldValidate: formState.isSubmitted });
                      setValue("kewarganegaraan_kode", o.v ? null : "ID");
                      // Field yang disembunyikan tidak boleh menyisakan isian tidak valid (galatnya tak terlihat
                      // sehingga Simpan diam saja): NIK setengah jadi saat pindah ke WNA, paspor saat kembali ke WNI.
                      const nik = (watch("nik") ?? "").trim();
                      if (o.v && nik && nik !== nikLamaRef.current && cekNik(nik)) setValue("nik", "");
                      if (!o.v) {
                        setValue("jenis_identitas_lain", "");
                        setValue("no_identitas_lain", "");
                      }
                      clearErrors(["nik", "jenis_identitas_lain", "no_identitas_lain"]);
                    }}
                    className="flex h-10 flex-1 items-center justify-center rounded-lg border border-border-strong text-sm font-semibold transition-colors aria-pressed:border-primary-600 aria-pressed:bg-primary-soft aria-pressed:text-primary-700 dark:aria-pressed:text-primary-300"
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </Field>
            {wna ? (
              <Field label="Negara asal" required error={errors.kewarganegaraan?.message} hint="ISO 3166-1">
                <NegaraCombobox
                  value={watch("kewarganegaraan_kode")}
                  onChange={(kode) => {
                    setValue("kewarganegaraan_kode", kode);
                    setValue("kewarganegaraan", kode ? namaNegara(kode) : "", { shouldValidate: formState.isSubmitted });
                  }}
                  invalid={!!errors.kewarganegaraan}
                />
              </Field>
            ) : null}
            {wna && (
              <>
                <Field label="Jenis identitas" required error={errors.jenis_identitas_lain?.message}>
                  <Select
                    {...register("jenis_identitas_lain")}
                    placeholder="— Pilih —"
                    invalid={!!errors.jenis_identitas_lain}
                    options={[
                      { value: "PASPOR", label: "Paspor" },
                      { value: "KITAS", label: "KITAS" },
                      { value: "KITAP", label: "KITAP" },
                      { value: "LAINNYA", label: "Lainnya" },
                    ]}
                  />
                </Field>
                <Field label="No. paspor / KITAS" required error={errors.no_identitas_lain?.message}>
                  <Input {...register("no_identitas_lain")} className="uppercase" invalid={!!errors.no_identitas_lain} />
                </Field>
              </>
            )}
            {/* WNI: NIK & No. kartu BPJS bersebelahan, tombol "Cek peserta BPJS" (VClaim) tepat di sampingnya
                — cek memakai kedua field itu & dapat mengisi otomatis identitas di bawahnya. */}
            {!wna && (
              <div className="sm:col-span-2">
                <BacaIdentitas
                  onAutofill={(isian) => {
                    const opt = { shouldDirty: true, shouldValidate: formState.isSubmitted };
                    for (const [k, v] of Object.entries(isian)) if (v != null && v !== "") setValue(k as keyof Values, v as never, opt);
                  }}
                />
                <CekPesertaBpjs
                  nik={watch("nik")}
                  noKartu={watch("no_bpjs")}
                  onAutofill={(d) => {
                    const opt = { shouldDirty: true, shouldValidate: formState.isSubmitted };
                    if (d.nama) setValue("nama", d.nama, opt);
                    if (d.nik) setValue("nik", d.nik, opt);
                    if (d.no_bpjs) setValue("no_bpjs", d.no_bpjs, opt);
                    if (d.tanggal_lahir) setValue("tanggal_lahir", d.tanggal_lahir, opt);
                    if (d.jenis_kelamin) setValue("jenis_kelamin", d.jenis_kelamin, opt);
                    if (d.no_hp && !watch("no_hp")) setValue("no_hp", d.no_hp, opt);
                    toast.success("Data peserta BPJS diisikan — periksa kembali sebelum menyimpan");
                  }}
                  fields={
                    <FormGrid cols={2} className="gap-3">
                      <Field label="NIK" required={umur === null || umur >= 1} error={errors.nik?.message} hint="16 digit sesuai KTP / KK. Bayi < 1 tahun boleh kosong.">
                        <Controller control={control} name="nik" render={({ field }) => <NikInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.nik} autoFocus={!pasien} />} />
                        <NikInfo nik={watch("nik")} tanggalLahir={tglLahir} jenisKelamin={watch("jenis_kelamin")} />
                        {/* Verifikasi NIK ke Dukcapil (memakai data tersimpan — hanya saat mengubah pasien). */}
                        {pasien?.id ? <VerifikasiDukcapil pasienId={pasien.id} nikTersimpan={pasien.nik} nikForm={watch("nik")} /> : null}
                        {/* Verifikasi wajah: pasien tersimpan memakai NIK tersimpan; pasien baru memakai NIK di form. */}
                        <div className="mt-1.5 empty:hidden">
                          <VerifikasiWajahTombol
                            pasienId={pasien?.id && /^\d{16}$/.test(String(pasien.nik ?? "")) && String(watch("nik") ?? "").trim() === pasien.nik ? pasien.id : undefined}
                            nik={pasien?.id ? null : watch("nik")}
                          />
                        </div>
                      </Field>
                      <Field label="No. kartu BPJS" error={errors.no_bpjs?.message} hint="13 digit (opsional)">
                        <Controller control={control} name="no_bpjs" render={({ field }) => <NoBpjsInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.no_bpjs} />} />
                      </Field>
                    </FormGrid>
                  }
                />
              </div>
            )}
            <Field label="Nama lengkap" required error={errors.nama?.message} className="sm:col-span-2">
              <Input {...register("nama")} placeholder="Sesuai identitas" className="uppercase" invalid={!!errors.nama} autoFocus={!pasien && wna} />
            </Field>
            <Field label="Jenis kelamin" required error={errors.jenis_kelamin?.message}>
              <div className="flex gap-2">
                {(["L", "P"] as const).map((jk) => (
                  <label
                    key={jk}
                    className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border-strong text-sm font-semibold transition-colors has-[:checked]:border-primary-600 has-[:checked]:bg-primary-soft has-[:checked]:text-primary-700 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary-500 dark:has-[:checked]:text-primary-300"
                  >
                    <input type="radio" value={jk} {...register("jenis_kelamin")} className="sr-only" />
                    {jk === "L" ? "Laki-laki" : "Perempuan"}
                  </label>
                ))}
              </div>
            </Field>
            <FormGrid cols={2} className="gap-3">
              <Field label="Tempat lahir">
                <Input {...register("tempat_lahir")} />
              </Field>
              <Field label="Tanggal lahir" required error={errors.tanggal_lahir?.message} hint={umur !== null && umur >= 0 ? `Umur ${umur} tahun` : undefined}>
                <Controller control={control} name="tanggal_lahir" render={({ field }) => <TanggalInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} max={hariIni()} invalid={!!errors.tanggal_lahir} />} />
              </Field>
            </FormGrid>
            {umur !== null && umur < 1 && (
              <Field label="Nama ibu kandung" required error={errors.nama_ibu?.message} hint="Identifikasi bayi (KMK 1423/2022).">
                <Input {...register("nama_ibu")} className="uppercase" invalid={!!errors.nama_ibu} />
              </Field>
            )}
            <Field label="No. HP" error={errors.no_hp?.message} hint="Untuk pengingat kontrol & hasil pemeriksaan.">
              <Controller control={control} name="no_hp" render={({ field }) => <TeleponInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.no_hp} />} />
            </Field>
            {wna && (
              <Field label="No. kartu BPJS" error={errors.no_bpjs?.message}>
                <Controller control={control} name="no_bpjs" render={({ field }) => <NoBpjsInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.no_bpjs} />} />
              </Field>
            )}
            <Field label="Penjamin default">
              <Combobox endpoint="/master/penjamin/options" value={watch("penjamin_id") ?? null} onChange={(v) => setValue("penjamin_id", v as number | null)} placeholder="Umum / BPJS / Asuransi" />
            </Field>
            <Field
              label="Riwayat alergi"
              className={wna ? undefined : "sm:col-span-2"}
              hint={
                pasien?.id
                  ? "Teks di sini hanya MENAMBAH alergi baru (belum terverifikasi). Untuk mengubah, memverifikasi, atau menyangkal alergi gunakan tab Alergi di detail pasien."
                  : "Pisahkan dengan koma. Dicatat sebagai alergi belum terverifikasi — lengkapi kode & reaksi di tab Alergi detail pasien / RME."
              }
            >
              <Input {...register("alergi")} placeholder="mis. Amoxicillin, seafood" />
            </Field>
          </FormGrid>
        </FormSection>

        {/* ---------------- 2. ALAMAT ---------------- */}
        <FormSection title="Alamat Sesuai Identitas">
          <Field label="Jalan, nomor rumah, dusun">
            <Textarea rows={2} {...register("alamat")} />
          </Field>
          <FormGrid cols={4}>
            <Field label="RT" error={errors.rt?.message}>
              <Controller control={control} name="rt" render={({ field }) => <RtRwInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.rt} />} />
            </Field>
            <Field label="RW" error={errors.rw?.message}>
              <Controller control={control} name="rw" render={({ field }) => <RtRwInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.rw} />} />
            </Field>
            <Field label="Kode pos" error={errors.kode_pos?.message}>
              <Controller control={control} name="kode_pos" render={({ field }) => <KodePosInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.kode_pos} />} />
            </Field>
          </FormGrid>
          <WilayahSelect value={watch("kelurahan_kode")} onChange={(v) => setValue("kelurahan_kode", v)} />
          <Checkbox
            {...register("domisili_sama", {
              onChange: (e) => {
                if (!e.target.checked) return;
                for (const k of DOMISILI) setValue(k, "");
                setValue("kelurahan_domisili_kode", null);
                clearErrors([...DOMISILI]);
              },
            })}
            label="Alamat domisili (tempat tinggal sekarang) sama dengan alamat identitas" />
          {!domisiliSama && (
            <div className="space-y-4 rounded-xl border border-dashed border-border-strong p-4">
              <p className="text-sm font-bold text-fg">Alamat Domisili</p>
              <Field label="Jalan, nomor rumah, dusun">
                <Textarea rows={2} {...register("alamat_domisili")} />
              </Field>
              <FormGrid cols={4}>
                <Field label="RT" error={errors.rt_domisili?.message}>
                  <Controller control={control} name="rt_domisili" render={({ field }) => <RtRwInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.rt_domisili} />} />
                </Field>
                <Field label="RW" error={errors.rw_domisili?.message}>
                  <Controller control={control} name="rw_domisili" render={({ field }) => <RtRwInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.rw_domisili} />} />
                </Field>
                <Field label="Kode pos" error={errors.kode_pos_domisili?.message}>
                  <Controller control={control} name="kode_pos_domisili" render={({ field }) => <KodePosInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.kode_pos_domisili} />} />
                </Field>
              </FormGrid>
              <WilayahSelect value={watch("kelurahan_domisili_kode")} onChange={(v) => setValue("kelurahan_domisili_kode", v)} />
            </div>
          )}
        </FormSection>

        {/* ---------------- 3. PELENGKAP (dilipat) ---------------- */}
        <CollapsibleSection
          title="Data Sosial"
          description="Agama, pendidikan, pekerjaan, status kawin, suku, bahasa, golongan darah — boleh dilengkapi belakangan."
          badge={<Badge tone={sosialError ? "danger" : terisiSosial ? "primary" : "neutral"}>{terisiSosial}/{SOSIAL.length} terisi</Badge>}
          defaultOpen={Boolean(pasien) || sosialError}
        >
          <FormGrid cols={3}>
            <Field label="Agama">
              <RefSelect kategori="AGAMA" {...register("agama")} />
            </Field>
            <Field label="Pendidikan terakhir">
              <RefSelect kategori="PENDIDIKAN" {...register("pendidikan")} />
            </Field>
            <Field label="Pekerjaan">
              <RefSelect kategori="PEKERJAAN" {...register("pekerjaan")} />
            </Field>
            <Field label="Status pernikahan">
              <RefSelect kategori="STATUS_KAWIN" {...register("status_kawin")} />
            </Field>
            <Field label="Suku">
              <Input {...register("suku")} />
            </Field>
            <Field label="Bahasa yang dikuasai" hint="Untuk penerjemah / edukasi. Kode BCP 47 otomatis.">
              <Controller control={control} name="bahasa" render={({ field }) => <BahasaInput value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Golongan darah">
              <div className="flex gap-2">
                <Select {...register("golongan_darah")} options={["-", "A", "B", "AB", "O"].map((g) => ({ value: g, label: g === "-" ? "Tidak tahu" : g }))} />
                <Select {...register("rhesus")} className="w-24" options={[{ value: "?", label: "Rh ?" }, { value: "+", label: "Rh +" }, { value: "-", label: "Rh −" }]} />
              </div>
            </Field>
            {!(umur !== null && umur < 1) && (
              <Field label="Nama ibu kandung" error={errors.nama_ibu?.message}>
                <Input {...register("nama_ibu")} className="uppercase" />
              </Field>
            )}
            <Field label="Telepon rumah" error={errors.telepon_rumah?.message}>
              <Controller control={control} name="telepon_rumah" render={({ field }) => <TeleponInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} placeholder="021-5551234" invalid={!!errors.telepon_rumah} />} />
            </Field>
            <Field label="Email" error={errors.email?.message}>
              <Input type="email" {...register("email")} invalid={!!errors.email} />
            </Field>
          </FormGrid>
        </CollapsibleSection>

        <CollapsibleSection
          title="Keluarga / Penanggung Jawab"
          description="Orang yang dapat dihubungi & bertanggung jawab atas pasien."
          badge={kontak.fields.length ? <Badge tone="primary">{kontak.fields.length} orang</Badge> : undefined}
          defaultOpen={kontak.fields.length > 0 || Boolean(errors.kontak)}
        >
          {kontak.fields.map((f, i) => (
            <div key={f.id} className="rounded-xl border border-border p-4">
              <FormGrid cols={4}>
                <Field label="Nama" required error={errors.kontak?.[i]?.nama?.message}>
                  <Input {...register(`kontak.${i}.nama`)} />
                </Field>
                <Field label="Hubungan" required error={errors.kontak?.[i]?.hubungan?.message}>
                  <RefSelect kategori="HUBUNGAN" {...register(`kontak.${i}.hubungan`)} />
                </Field>
                <Field label="NIK" hint="Wajib untuk ibu kandung bayi tanpa NIK" error={errors.kontak?.[i]?.nik?.message}>
                  <Controller control={control} name={`kontak.${i}.nik`} render={({ field }) => <NikInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.kontak?.[i]?.nik} />} />
                </Field>
                <Field label="No. HP" error={errors.kontak?.[i]?.no_hp?.message}>
                  <Controller control={control} name={`kontak.${i}.no_hp`} render={({ field }) => <TeleponInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!errors.kontak?.[i]?.no_hp} />} />
                </Field>
                <div className="flex items-end justify-between gap-2">
                  <label className="flex h-10 items-center gap-2 text-sm">
                    <input type="checkbox" {...register(`kontak.${i}.is_penanggung`)} className="size-4 accent-[var(--brand)]" /> Penanggung
                  </label>
                  <Button variant="danger-ghost" size="icon" onClick={() => kontak.remove(i)} aria-label="Hapus kontak">
                    <Trash2 />
                  </Button>
                </div>
              </FormGrid>
            </div>
          ))}
          <Button variant="outline" size="sm" icon={<Plus />} onClick={() => kontak.append({ nama: "", hubungan: "", nik: "", no_hp: "", alamat: "", is_penanggung: kontak.fields.length === 0 })} disabled={kontak.fields.length >= 5}>
            Tambah keluarga
          </Button>
        </CollapsibleSection>
      </form>
    </Drawer>
  );
}
