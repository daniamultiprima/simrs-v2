"use client";

/**
 * IDENTITAS RUMAH SAKIT — tampil di kop dokumen, halaman login, kiosk, layar antrean.
 */
import { useState } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { Award, Building2, ChevronRight, UserRoundCheck } from "lucide-react";
import type { RumahSakit } from "@/lib/types";
import { useBranding } from "@/components/providers/branding";
import { Input, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { KodePosInput, NpwpInput } from "@/components/ui/standar-input";
import { cekNpwp, cekTelepon, normalKodePos, validKodePpk, validKodeRs } from "@/lib/standar";
import { Spinner } from "@/components/ui/feedback";
import { SaveBar, SettingCard } from "./setting-card";
import { useSettingGroup } from "./use-setting-group";

type K = keyof RumahSakit;

/**
 * Cek standar di layar (sama dengan CEK_STANDAR_PENGATURAN server). Hanya untuk nilai yang DIUBAH:
 * nilai lama yang belum standar tidak menghalangi penyimpanan field lain.
 */
function cekIdentitas(d: RumahSakit, saved: RumahSakit | undefined): Record<string, string> {
  const e: Record<string, string> = {};
  const ubah = (k: K) => String(d[k] ?? "").trim() !== "" && String(d[k] ?? "") !== String(saved?.[k] ?? "");
  if (ubah("kode_rs") && !validKodeRs(d.kode_rs)) e.kode_rs = "Kode RS Kemenkes 7 digit (lama) atau 10 digit (kode sarana nasional KMK 2/2025)";
  if (ubah("kode_ppk_bpjs") && !validKodePpk(d.kode_ppk_bpjs)) e.kode_ppk_bpjs = "Kode PPK BPJS 8 karakter: 4 angka + 1 huruf + 3 angka, mis. 0301R001";
  if (ubah("npwp")) {
    const p = cekNpwp(d.npwp);
    if (p) e.npwp = p;
  }
  if (ubah("kode_pos") && normalKodePos(d.kode_pos) === null) e.kode_pos = "Kode pos harus 5 digit";
  if (ubah("telepon")) {
    const t = String(d.telepon);
    // Kop surat boleh beberapa nomor ("(061) 123456 / 0812-…") → satu nomor dicek E.164, beberapa nomor dicek karakternya.
    if (/[/,;]/.test(t)) {
      if (!/^[0-9+()\-/.,\s]+$/.test(t) || (t.match(/\d/g) ?? []).length < 5) e.telepon = "Telepon hanya angka, spasi, ( ) + - / , — mis. (061) 123456 / 0812-3456-7890";
    } else {
      const h = cekTelepon(t);
      if (!h.ok) e.telepon = h.pesan;
    }
  }
  return e;
}

export function IdentitasTab() {
  const g = useSettingGroup("rumah_sakit");
  const { applyBranding } = useBranding();
  const [lokal, setLokal] = useState<Record<string, string>>({});
  if (g.isLoading || !g.draft) return <Spinner />;
  const d = g.draft;
  const galat = (key: K) => g.errors[key] ?? lokal[key];
  const ubah = <F extends K>(key: F, v: RumahSakit[F]) => {
    g.set(key, v);
    if (lokal[key])
      setLokal((x) => {
        const sisa = { ...x };
        delete sisa[key];
        return sisa;
      });
  };

  const text = (key: K, label: string, opts: { required?: boolean; placeholder?: string; max?: number; span?: boolean; type?: string; hint?: string; upper?: boolean; inputMode?: "numeric" | "tel" } = {}) => (
    <Field label={label} required={opts.required} error={galat(key)} hint={opts.hint} className={opts.span ? "sm:col-span-2" : undefined}>
      <Input type={opts.type} inputMode={opts.inputMode} value={d[key] ?? ""} onChange={(e) => ubah(key, (opts.upper ? e.target.value.toUpperCase() : e.target.value) as RumahSakit[typeof key])} maxLength={opts.max} placeholder={opts.placeholder} invalid={!!galat(key)} />
    </Field>
  );

  const save = async () => {
    if (!d.nama.trim()) {
      toast.error("Nama rumah sakit wajib diisi");
      return;
    }
    const e = cekIdentitas(d, g.saved);
    setLokal(e);
    if (Object.keys(e).length) {
      toast.error(Object.values(e)[0]);
      return;
    }
    const res = await g.save();
    // Nama RS di sidebar/login langsung ikut berubah.
    if (res) applyBranding({ rumah_sakit: res as RumahSakit });
  };

  return (
    <div className="space-y-6">
      <SettingCard title="Profil Rumah Sakit" description="Dipakai di kop surat, kuitansi, layar antrean & halaman login." icon={<Building2 />}>
        <FormGrid cols={2}>
          {text("nama", "Nama rumah sakit", { required: true, max: 150, span: true, placeholder: "RS ..." })}
          {text("nama_singkat", "Nama singkat", { max: 40, placeholder: "Tampil di sidebar" })}
          {text("kode_rs", "Kode RS (Kemenkes / SIRS)", { max: 20, inputMode: "numeric", hint: "Kode RS Kemenkes 7 atau 10 digit" })}
          {text("kode_ppk_bpjs", "Kode PPK BPJS", { max: 20, upper: true, placeholder: "mis. 0301R001", hint: "Kode PPK BPJS 8 karakter, mis. 0301R001" })}
          {text("pemilik", "Pemilik / badan penyelenggara", { max: 150, placeholder: "PT / Yayasan ..." })}
          {text("no_izin_operasional", "No. izin operasional", { max: 80 })}
          <Field label="NPWP badan" error={galat("npwp")} hint="16 digit (NPWP 15 digit lama diubah otomatis)">
            <NpwpInput value={d.npwp ?? ""} onChange={(v) => ubah("npwp", v)} invalid={!!galat("npwp")} />
          </Field>
          <Field label="Alamat" className="sm:col-span-2">
            <Textarea rows={2} value={d.alamat} onChange={(e) => g.set("alamat", e.target.value)} maxLength={255} />
          </Field>
          {text("kota", "Kota / Kabupaten", { max: 80 })}
          {text("provinsi", "Provinsi", { max: 80 })}
          <Field label="Kode pos" error={galat("kode_pos")}>
            <KodePosInput value={d.kode_pos ?? ""} onChange={(v) => ubah("kode_pos", v)} invalid={!!galat("kode_pos")} />
          </Field>
          {/* Teks kop surat — boleh beberapa nomor (server tidak mengubah ke E.164), jadi bukan TeleponInput. */}
          {text("telepon", "Telepon", { max: 40, inputMode: "tel", placeholder: "(061) 123456 / 0812-3456-7890", hint: "Satu nomor dicek formatnya; beberapa nomor pisahkan dengan /" })}
          {text("email", "Email", { max: 120, type: "email" })}
          {text("website", "Website", { max: 120 })}
        </FormGrid>
        {!d.nama.trim() && <p className="mt-3 text-sm font-medium text-danger">Nama rumah sakit wajib diisi.</p>}
        <p className="mt-3 text-sm text-muted">Jenis RS, kelas A–D (tarif JKN) & pelayanan unggulan kini diatur di tab <b>Klasifikasi RS</b> (Permenkes 6/2026, SE 7066/2026).</p>
      </SettingCard>

      <SettingCard
        title="Kompetensi Layanan"
        description="Permenkes 6/2026 mengganti kelas A/B/C/D dengan tingkat kompetensi (Dasar · Madya · Utama · Paripurna) per kelompok layanan. Data ini dipakai untuk rujukan berbasis kompetensi."
        icon={<Award />}
        actions={
          <Link href="/master/kompetensi-layanan" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
            Kelola kompetensi <ChevronRight className="size-3.5" />
          </Link>
        }
      >
        <p className="text-sm text-muted">Isi setiap kelompok layanan yang sudah ditetapkan beserta nomor penetapan & masa berlakunya.</p>
      </SettingCard>

      <SettingCard title="Pimpinan" description="Ditampilkan pada dokumen yang memerlukan tanda tangan direktur." icon={<UserRoundCheck />}>
        <FormGrid cols={2}>
          {text("direktur", "Nama direktur", { max: 150 })}
          {text("no_induk_direktur", "No. induk / NIK direktur", { max: 40 })}
        </FormGrid>
      </SettingCard>

      <SaveBar dirty={g.dirty} saving={g.saving} onSave={save} onReset={g.reset} />
    </div>
  );
}
