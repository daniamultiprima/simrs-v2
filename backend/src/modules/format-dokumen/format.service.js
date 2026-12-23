/**
 * LAYANAN FORMAT DOKUMEN & EKSPOR — baca/tulis tabel `format_dokumen` + cache.
 *
 * Dipakai:
 *  - modules/format-dokumen/module.js  (API Super Admin & konfigurasi efektif halaman cetak)
 *  - modules/ekspor/module.js          (ekspor streaming server)
 *  - modules/laporan/laporan.routes.js (CSV laporan manajemen)
 */
import { query } from '../../db/pool.js';
import { DOKUMEN, REGISTRI_DOKUMEN } from '../../config/dokumen/index.js';
import { EKSPOR_KLIEN } from '../../config/dokumen/ekspor.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { DATASETS, humanize } from '../ekspor/ekspor.datasets.js';
import { REPORTS } from '../laporan/laporan.service.js';
import { KODE_EKSPOR_SEMUA, eksporDariBerkas, eksporEfektif, formatEfektif } from './format.inti.js';

// -----------------------------------------------------------------------------
// Registri ekspor (server + laporan + browser)
// -----------------------------------------------------------------------------
let registriEksporCache = null;

/** Semua ekspor yang bisa diatur: `_semua`, dataset server, laporan manajemen, ekspor browser. */
export function registriEkspor() {
  if (registriEksporCache) return registriEksporCache;
  const server = Object.entries(DATASETS).map(([kode, ds]) => ({
    kode,
    nama: ds.nama,
    kategori: kode.startsWith('master-') ? 'Master Data (ekspor server)' : 'Data (ekspor server)',
    sumber: 'server',
    awalan: [ds.modul],
    kolom: ds.kolom ? ds.kolom.map((c) => ({ key: c.key, header: c.header })) : null,
  }));
  const laporan = Object.keys(REPORTS).map((n) => ({
    kode: `laporan-${n}`,
    nama: `Laporan ${humanize(n.replace(/-/g, '_'))}`,
    kategori: 'Laporan Manajemen',
    sumber: 'laporan',
    awalan: [`laporan-${n}`],
    kolom: null,
  }));
  const klien = EKSPOR_KLIEN.map((e) => ({ ...e, sumber: 'klien', kolom: null }));
  registriEksporCache = [{ kode: KODE_EKSPOR_SEMUA, nama: 'Default semua ekspor', kategori: 'Umum', sumber: 'semua', awalan: [], kolom: null }, ...server, ...laporan, ...klien];
  return registriEksporCache;
}

export function entriEkspor(kode) {
  return registriEkspor().find((e) => e.kode === kode) ?? null;
}

/** Kode ekspor dari kode eksplisit atau nama berkas bawaan (awalan terpanjang). */
export function kenaliEkspor({ kode, berkas } = {}) {
  if (kode && entriEkspor(kode)) return kode;
  const e = berkas ? eksporDariBerkas(registriEkspor().filter((x) => x.sumber !== 'semua'), berkas) : null;
  return e?.kode ?? KODE_EKSPOR_SEMUA;
}

// -----------------------------------------------------------------------------
// Penyimpanan + cache
// -----------------------------------------------------------------------------
let cache = null;
let cacheAt = 0;

/** Map "<JENIS>:<kode>" → { nilai, versi, updated_at, updated_by } */
export async function semuaOverride() {
  if (cache && Date.now() - cacheAt < 60_000) return cache;
  const rows = await query(
    `SELECT f.jenis, f.kode, f.nilai, f.versi, f.updated_at, p.nama AS updated_by_nama
       FROM format_dokumen f LEFT JOIN pengguna p ON p.id = f.updated_by`,
  );
  cache = new Map(rows.map((r) => [`${r.jenis}:${r.kode}`, { nilai: typeof r.nilai === 'string' ? JSON.parse(r.nilai) : r.nilai, versi: r.versi, updated_at: r.updated_at, updated_by_nama: r.updated_by_nama }]));
  cacheAt = Date.now();
  return cache;
}

export function hapusCache() {
  cache = null;
}

export async function overrideDari(jenis, kode) {
  return (await semuaOverride()).get(`${jenis}:${kode}`) ?? null;
}

/** Konfigurasi efektif satu dokumen (null bila kode tidak terdaftar). */
export async function dokumenEfektif(kode) {
  const def = DOKUMEN.get(kode);
  if (!def) return null;
  const [g, o] = await Promise.all([getSetting('dokumen').catch(() => ({})), overrideDari('DOKUMEN', kode)]);
  return formatEfektif(def, g, o?.nilai);
}

/** Konfigurasi efektif satu ekspor (selalu ada: kode tak dikenal = profil _semua). */
export async function eksporEfektifDari(kode) {
  const [semua, o] = await Promise.all([overrideDari('EKSPOR', KODE_EKSPOR_SEMUA), kode && kode !== KODE_EKSPOR_SEMUA ? overrideDari('EKSPOR', kode) : null]);
  return eksporEfektif(semua?.nilai, o?.nilai);
}

export { REGISTRI_DOKUMEN, DOKUMEN };
