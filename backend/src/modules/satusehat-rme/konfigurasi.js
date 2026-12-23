/**
 * KONFIGURASI INTEGRASI "SATUSEHAT RME — riwayat lintas fasyankes & KYC" (N3-17).
 *
 * Kredensial (Client ID/Secret, Auth URL, FHIR Base URL) MEMAKAI integrasi SATUSEHAT yang sudah ada —
 * tidak diduplikasi. Integrasi ini hanya sakelar & parameter tambahan, NONAKTIF bawaan:
 *   - riwayat_aktif + dasar_akses (WAJIB diisi: mis. nomor PKS/izin akses data SATUSEHAT dari Kemenkes
 *     dan rujukan kebijakan internal) → tanpa keduanya pembacaan riwayat ditolak 503.
 *   - masa berlaku persetujuan pasien bawaan (hari) & daftar resource yang boleh dibaca.
 *   - KYC: base URL (sandbox https://api-satusehat-stg.dto.kemkes.go.id/kyc/v1, produksi
 *     https://api-satusehat.kemkes.go.id/kyc/v1 — juknis KYC v6.4 hlm. 23 & 41), mode permintaan
 *     Generate URL: JSON (application/json, tak terenkripsi) atau TERENKRIPSI (text/plain ber-armor,
 *     butuh public key SATUSEHAT dari Library KYC — lihat kyc.crypto.js untuk asumsi algoritma).
 */
import { INTEGRASI_DEF } from '../../core/integrasi.js';

export const KODE = 'SATUSEHAT_RME';

/** Resource ringkas yang dapat dibaca + parameter pencarian pasien (FHIR R4 / SATUSEHAT). */
export const RESOURCE_RIWAYAT = {
  Encounter: { param: 'subject', label: 'Kunjungan' },
  Condition: { param: 'subject', label: 'Diagnosis / kondisi' },
  AllergyIntolerance: { param: 'patient', label: 'Alergi' },
  MedicationRequest: { param: 'subject', label: 'Peresepan obat' },
  MedicationStatement: { param: 'subject', label: 'Riwayat penggunaan obat' },
  Immunization: { param: 'patient', label: 'Imunisasi' },
  Composition: { param: 'subject', label: 'Resume medis' },
};
export const DAFTAR_RESOURCE = Object.keys(RESOURCE_RIWAYAT);

INTEGRASI_DEF[KODE] = {
  nama: 'SATUSEHAT RME — Riwayat lintas fasyankes & KYC SATUSEHAT Mobile',
  deskripsi:
    'Membaca riwayat ringkas pasien dari SATUSEHAT (baca-saja, atas persetujuan pasien) dan Verifikasi Profil (KYC) SATUSEHAT Mobile. Memakai kredensial integrasi SATUSEHAT. Isi "Dasar akses" sebelum mengaktifkan pembacaan riwayat.',
  fields: [
    { key: 'riwayat_aktif', label: 'Aktifkan pembacaan riwayat lintas fasyankes', type: 'bool' },
    { key: 'dasar_akses', label: 'Dasar akses data SATUSEHAT (no. PKS/izin Kemenkes, kebijakan RS) — WAJIB', type: 'text', placeholder: 'PKS …/2026; SK Direktur …' },
    { key: 'resource', label: `Resource yang boleh dibaca (pisahkan koma; kosong = semua: ${DAFTAR_RESOURCE.join(', ')})`, type: 'text' },
    { key: 'masa_persetujuan_hari', label: 'Masa berlaku persetujuan pasien bawaan (hari, 1–730)', type: 'number', placeholder: '365' },
    { key: 'maks_entri', label: 'Maksimal entri per resource yang ditampilkan (10–200)', type: 'number', placeholder: '100' },
    { key: 'kyc_aktif', label: 'Aktifkan KYC SATUSEHAT Mobile', type: 'bool' },
    { key: 'kyc_base_url', label: 'Base URL KYC', type: 'url', placeholder: 'https://api-satusehat.kemkes.go.id/kyc/v1', default_dev: 'https://api-satusehat-stg.dto.kemkes.go.id/kyc/v1' },
    { key: 'kyc_mode', label: 'Mode Generate URL: JSON | TERENKRIPSI', type: 'text', placeholder: 'JSON' },
    { key: 'batas_waktu_detik', label: 'Batas waktu panggilan (detik, 5–60)', type: 'number', placeholder: '20' },
    { key: 'kyc_public_key', label: 'Public key SATUSEHAT untuk KYC (PEM, dari Library KYC; wajib untuk mode TERENKRIPSI)', type: 'password', rahasia: true },
  ],
};

const angka = (v, min, max, bawaan) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : bawaan;
};
const benar = (v) => v === true || v === 1 || v === '1' || v === 'true';

/** Normalisasi konfigurasi (tanpa rahasia). */
export function bacaKonfigurasi(cfg) {
  const k = cfg?.konfigurasi ?? {};
  const resource = String(k.resource ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => DAFTAR_RESOURCE.includes(s));
  const mode = String(k.kyc_mode ?? 'JSON').trim().toUpperCase() === 'TERENKRIPSI' ? 'TERENKRIPSI' : 'JSON';
  return {
    aktif: Boolean(cfg?.aktif),
    mode_lingkungan: cfg?.mode ?? 'DEV',
    riwayat_aktif: Boolean(cfg?.aktif) && benar(k.riwayat_aktif),
    dasar_akses: String(k.dasar_akses ?? '').trim() || null,
    resource: resource.length ? [...new Set(resource)] : [...DAFTAR_RESOURCE],
    masa_persetujuan_hari: angka(k.masa_persetujuan_hari, 1, 730, 365),
    maks_entri: angka(k.maks_entri, 10, 200, 100),
    kyc_aktif: Boolean(cfg?.aktif) && benar(k.kyc_aktif),
    kyc_base_url: String(k.kyc_base_url ?? '').trim().replace(/\/+$/, '') || null,
    kyc_mode: mode,
    batas_waktu_ms: angka(k.batas_waktu_detik, 5, 60, 20) * 1000,
    kyc_public_key_terisi: Boolean(cfg?.rahasia?.kyc_public_key),
  };
}
