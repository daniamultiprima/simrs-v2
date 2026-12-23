/**
 * KONFIGURASI PERAN INSTALASI DI GRUP RS (N3-04) — satu baris `grup_rs_konfigurasi` (id = 1).
 *   NONAKTIF : instalasi berdiri sendiri (bawaan).
 *   HUB      : instalasi induk grup — registri anggota, tarik KPI, terbit master, relai rujukan, SSO.
 *   ANGGOTA  : terhubung ke satu hub lewat paket aktivasi (kunci dua arah dari hub).
 * Rahasia (kunci M2M) disimpan terenkripsi (core/vault.js) dan TIDAK PERNAH dikirim ke browser.
 */
import { query, queryOne } from '../../db/pool.js';
import { decryptSecret } from '../../core/vault.js';
import { AppError } from '../../core/errors.js';
import { rahasiaValid } from './m2m.js';

/** Baris konfigurasi (dibuat bila belum ada). */
export async function bacaKonfigurasi(conn, { kunci = false } = {}) {
  const sql = `SELECT * FROM grup_rs_konfigurasi WHERE id = 1${kunci ? ' FOR UPDATE' : ''}`;
  let row = await queryOne(sql, [], conn);
  if (!row) {
    await query('INSERT IGNORE INTO grup_rs_konfigurasi (id) VALUES (1)', [], conn);
    row = await queryOne(sql, [], conn);
  }
  return row;
}

/** Dekripsi rahasia konfigurasi ANGGOTA → {hub, anggota} atau null. */
export function rahasiaAnggota(row, kolom = 'rahasia') {
  if (!row?.[kolom]) return null;
  try {
    const r = decryptSecret(row[kolom]);
    return rahasiaValid(r) ? r : null;
  } catch {
    console.error('[grup-rs] rahasia konfigurasi tidak bisa didekripsi (APP_KEY berubah?)');
    return null;
  }
}

/** Bentuk aman untuk frontend (tanpa rahasia). `lengkap` = pemegang grup_rs.kelola. */
export function konfigurasiPublik(row, { lengkap = false } = {}) {
  const dasar = {
    peran: row.peran,
    status: row.status,
    kode_rs: row.kode_rs,
    nama_rs: row.nama_rs,
    ikut_layanan: Boolean(row.ikut_layanan),
    hub: row.peran === 'ANGGOTA' ? { kode: row.hub_kode, nama: row.hub_nama } : null,
    sso_aktif: Boolean(row.sso_aktif),
  };
  if (!lengkap) return dasar;
  return {
    ...dasar,
    izinkan_privat: Boolean(row.izinkan_privat),
    hub: row.peran === 'ANGGOTA' ? { kode: row.hub_kode, nama: row.hub_nama, url_api: row.hub_url_api } : null,
    // HUB: kolom hub_url_api berisi URL API publik hub SENDIRI (dicantumkan di paket aktivasi anggota).
    url_api_hub: row.peran === 'HUB' ? row.hub_url_api : null,
    kunci_hub_id: row.kunci_hub_id,
    kunci_anggota_id: row.kunci_anggota_id,
    rahasia_tersimpan: Boolean(row.rahasia),
    bagikan_keuangan: Boolean(row.bagikan_keuangan),
    sso_percaya_2fa_hub: Boolean(row.sso_percaya_2fa_hub),
    aktivasi_at: row.aktivasi_at,
    galat_terakhir: row.galat_terakhir,
    updated_at: row.updated_at,
  };
}

/** Pastikan instalasi berperan tertentu (409 bila tidak). */
export async function wajibPeran(peran, conn) {
  const row = await bacaKonfigurasi(conn);
  if (row.peran !== peran) {
    const label = { HUB: 'hub grup', ANGGOTA: 'anggota grup' }[peran] ?? peran;
    throw new AppError(409, 'GRUP_PERAN_SALAH', `Fitur ini hanya untuk instalasi yang berperan sebagai ${label}. Atur di Grup RS → Pengaturan.`);
  }
  return row;
}

/** Anggota yang terhubung aktif ke hub beserta kuncinya (409 bila belum). */
export async function wajibAnggotaAktif(conn) {
  const row = await wajibPeran('ANGGOTA', conn);
  if (row.status !== 'AKTIF') throw new AppError(409, 'GRUP_BELUM_AKTIF', `Keanggotaan grup berstatus ${row.status} — aktivasi dengan hub belum selesai atau sudah dicabut.`);
  const r = rahasiaAnggota(row);
  if (!r) throw new AppError(409, 'GRUP_KUNCI_HILANG', 'Kunci M2M grup tidak tersedia. Minta hub menerbitkan ulang paket aktivasi.');
  return { konf: row, rahasia: r };
}

/** Kode RS lokal sebagai simpul layanan grup (anggota, atau hub yang ikut layanan). */
export function kodeSimpul(row) {
  if (row.peran === 'ANGGOTA' && row.status === 'AKTIF') return row.kode_rs;
  if (row.peran === 'HUB' && row.ikut_layanan && row.kode_rs) return row.kode_rs;
  return null;
}
