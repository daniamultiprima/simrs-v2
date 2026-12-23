"use client";

/**
 * GERBANG BIOMETRIK di form SEP (P1-12).
 *
 * Menampilkan pratinjau keputusan server (GET /sep-biometrik/cek): apakah SEP ini wajib
 * validasi biometrik menurut aturan RS, status validasi peserta hari itu di VClaim, dan —
 * bila wajib tetapi belum tervalidasi — pilihan ALASAN PENGECUALIAN yang ikut dikirim di
 * POST /bpjs/sep (`biometrik: { alasan_kode, alasan_teks }`, tidak dikirim ke BPJS; dicatat
 * di laporan kepatuhan). Mode BLOKIR tanpa alasan → server menolak 409 BIOMETRIK_BELUM.
 *
 * Pratinjau dijalankan oleh pemanggil lewat `useCekBiometrik` agar form tahu kapan alasan
 * perlu dikirim. Bila pratinjau tidak tersedia (izin / galat), status sidik jari biasa
 * (FingerprintStatus) tetap ditampilkan.
 */
import { Fingerprint, RefreshCw } from "lucide-react";
import { Alert } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { FingerprintStatus } from "./fingerprint-status";
import { MODE_BIOMETRIK, STATUS_BIOMETRIK, type AlasanBiometrik, type CekBiometrik } from "./api";

export type PengecualianBiometrik = { alasan_kode: string; alasan_teks: string };
export const PENGECUALIAN_KOSONG: PengecualianBiometrik = { alasan_kode: "", alasan_teks: "" };

/** Alasan wajib dilengkapi sebelum kirim? (LAINNYA perlu penjelasan ≥ 10 karakter — sama dengan server). */
export function galatPengecualian(v: PengecualianBiometrik): string | null {
  if (v.alasan_kode === "LAINNYA" && v.alasan_teks.trim().length < 10) return "Jelaskan alasan pengecualian (minimal 10 karakter)";
  return null;
}

/** Perlu alasan pengecualian? (wajib biometrik & belum tervalidasi, atau server sudah memblokir). */
export const perluAlasanBiometrik = (d: CekBiometrik | undefined, diblokir: boolean) => diblokir || Boolean(d?.wajib && d.status !== "VALID");

export function BiometrikGerbang({
  noKartu,
  tanggal,
  cek,
  memuat,
  galat,
  diblokir,
  alasanServer,
  value,
  onChange,
  onCekUlang,
}: {
  noKartu: string;
  tanggal: string;
  cek: CekBiometrik | undefined;
  memuat: boolean;
  galat: unknown;
  /** Server menolak SEP (409 BIOMETRIK_BELUM) pada percobaan terakhir. */
  diblokir: boolean;
  /** Daftar alasan dari respons 409 (bila pratinjau tidak tersedia). */
  alasanServer?: AlasanBiometrik;
  value: PengecualianBiometrik;
  onChange: (v: PengecualianBiometrik) => void;
  onCekUlang: () => void;
}) {
  if (!/^\d{13}$/.test(noKartu)) return null;
  // Pratinjau tidak tersedia → tampilan status sidik jari biasa (perilaku sebelumnya).
  if ((galat || !cek) && !diblokir) return memuat ? null : <FingerprintStatus noKartu={noKartu} tanggal={tanggal} />;
  if (cek && !cek.wajib && !diblokir) return <FingerprintStatus noKartu={noKartu} tanggal={tanggal} />;

  const judul = <span className="inline-flex items-center gap-1.5"><Fingerprint className="size-4" /> Validasi biometrik</span>;
  if (cek?.status === "VALID" && !diblokir) {
    return (
      <Alert tone="success" title={judul}>
        {cek.pesan ?? "Peserta sudah melakukan validasi biometrik pada tanggal pelayanan."}
      </Alert>
    );
  }

  const blokir = diblokir || cek?.mode === "BLOKIR";
  const alasan = cek?.alasan ?? alasanServer ?? {};
  const galatTeks = galatPengecualian(value);
  return (
    <Alert tone={blokir ? "danger" : "warning"} title={judul}>
      <p>
        <b>{cek ? STATUS_BIOMETRIK[cek.status] : "Belum validasi"}</b>
        {cek?.pesan ? ` — ${cek.pesan}` : ""}. Aturan RS mewajibkan validasi sidik jari / FRISTA untuk SEP ini
        {cek ? ` (mode ${MODE_BIOMETRIK[cek.mode].label.toLowerCase()})` : ""}.
      </p>
      <p className="mt-1">
        {blokir
          ? "SEP tidak dapat diterbitkan sebelum pasien validasi biometrik, kecuali Anda mengisi alasan pengecualian di bawah."
          : "SEP tetap dapat diterbitkan, tetapi tercatat tanpa validasi di laporan kepatuhan. Isi alasan pengecualian bila validasi memang tidak memungkinkan."}
      </p>
      <div className="mt-3 rounded-xl border border-border bg-surface p-3 text-fg">
        <FormGrid cols={2} className="gap-3">
          <Field label="Alasan pengecualian" required={blokir}>
            <Select value={value.alasan_kode} onChange={(e) => onChange({ ...value, alasan_kode: e.target.value })} placeholder={blokir ? "— Pilih alasan —" : "— Tanpa pengecualian —"} options={Object.entries(alasan).map(([k, label]) => ({ value: k, label }))} />
          </Field>
          <Field label="Keterangan" required={value.alasan_kode === "LAINNYA"} error={value.alasan_kode && value.alasan_teks ? galatTeks ?? undefined : undefined} hint={value.alasan_kode === "LAINNYA" ? "Minimal 10 karakter" : "Opsional, mis. GCS 8 saat admisi"}>
            <Input value={value.alasan_teks} maxLength={255} disabled={!value.alasan_kode} onChange={(e) => onChange({ ...value, alasan_teks: e.target.value })} />
          </Field>
        </FormGrid>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted">Pasien baru selesai validasi di alat FRISTA / sidik jari? Cek ulang statusnya.</p>
          <Button size="sm" variant="outline" icon={<RefreshCw />} loading={memuat} onClick={onCekUlang}>Cek ulang</Button>
        </div>
      </div>
    </Alert>
  );
}
