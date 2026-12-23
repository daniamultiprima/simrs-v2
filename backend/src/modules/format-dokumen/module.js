/**
 * FORMAT DOKUMEN & EKSPOR — /api/v1/format-dokumen
 *
 * Super Admin / Admin RS (izin `pengaturan.format_dokumen`) mengatur format SETIAP dokumen
 * cetak & ekspor data per rumah sakit tanpa mengubah kode. Registri dokumen ada di
 * config/dokumen/*.js; registri ekspor di config/dokumen/ekspor.js + katalog dataset ekspor.
 *
 * Baca (semua pengguna login — dipakai halaman cetak & tombol ekspor):
 *   GET  /registri                          katalog kertas, font, placeholder, dokumen, & ekspor
 *   GET  /dokumen/efektif?kode=|rute=       konfigurasi efektif satu dokumen (null bila tak terdaftar)
 *   GET  /ekspor/efektif?kode=|berkas=      konfigurasi efektif satu ekspor + identitas RS & pengguna
 *
 * Kelola (pengaturan.format_dokumen):
 *   GET    /                                daftar dokumen & ekspor + status "diubah"
 *   GET    /dokumen/:kode                   definisi, bawaan, override, efektif, versi
 *   PUT    /dokumen/:kode   { nilai, versi } simpan override (409 bila versi berubah)
 *   DELETE /dokumen/:kode                   kembalikan ke bawaan
 *   GET|PUT|DELETE /ekspor/:kode            sama untuk ekspor (`_semua` = default semua ekspor)
 *   GET    /ekspor/:kode/kolom              kolom dataset server (untuk penyusun kolom)
 *   GET    /profil                          unduh seluruh profil format (JSON)
 *   POST   /profil      { profil, mode }    impor profil (mode: gabung | ganti)
 *
 * Semua perubahan dicatat di jejak audit (entitas format_dokumen).
 */
import { Router } from 'express';
import { z } from 'zod';
import { pool, query, queryOne, transaction } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { AppError, NotFound, ValidationError } from '../../core/errors.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { dokumenDariRute } from '../../config/dokumen/index.js';
import { FONT_DOKUMEN, FORMAT_ANGKA, FORMAT_RUPIAH, FORMAT_TANGGAL, KERTAS, PLACEHOLDER_DOKUMEN, PLACEHOLDER_EKSPOR } from '../../config/dokumen/kertas.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { DATASETS, humanize, guessFormat } from '../ekspor/ekspor.datasets.js';
import { KODE_EKSPOR_SEMUA, EKSPOR_BAWAAN, eksporEfektif, bersihkanOverrideDokumen, bersihkanOverrideEkspor, formatBawaan, formatEfektif } from './format.inti.js';
import { DOKUMEN, REGISTRI_DOKUMEN, dokumenEfektif, eksporEfektifDari, entriEkspor, hapusCache, kenaliEkspor, overrideDari, registriEkspor, semuaOverride } from './format.service.js';

const router = Router();
router.use(requireAuth);
const KELOLA = requirePermission('pengaturan.format_dokumen');
const VERSI_PROFIL = 1;

// ---------------------------------------------------------------------------
// Baca (semua pengguna login)
// ---------------------------------------------------------------------------
router.get('/registri', (_req, res) => {
  ok(res, {
    kertas: KERTAS,
    font: FONT_DOKUMEN,
    placeholder_dokumen: PLACEHOLDER_DOKUMEN,
    placeholder_ekspor: PLACEHOLDER_EKSPOR,
    format_tanggal: Object.keys(FORMAT_TANGGAL),
    format_angka: Object.keys(FORMAT_ANGKA),
    format_rupiah: Object.keys(FORMAT_RUPIAH),
    dokumen: REGISTRI_DOKUMEN,
    ekspor: registriEkspor(),
  });
});

router.get('/dokumen/efektif', async (req, res) => {
  const kode = typeof req.query.kode === 'string' ? req.query.kode : null;
  const rute = typeof req.query.rute === 'string' ? req.query.rute.slice(0, 300) : null;
  const def = kode ? DOKUMEN.get(kode) : rute ? dokumenDariRute(rute) : null;
  res.set('Cache-Control', 'no-store');
  return ok(res, def ? await dokumenEfektif(def.kode) : null);
});

router.get('/ekspor/efektif', async (req, res) => {
  const kode = kenaliEkspor({ kode: typeof req.query.kode === 'string' ? req.query.kode : null, berkas: typeof req.query.berkas === 'string' ? req.query.berkas.slice(0, 200) : null });
  const rs = await getSetting('rumah_sakit').catch(() => ({}));
  res.set('Cache-Control', 'no-store');
  return ok(res, {
    kode,
    efektif: await eksporEfektifDari(kode),
    rs: { nama: rs.nama ?? '', nama_singkat: rs.nama_singkat ?? '', alamat: [rs.alamat, rs.kota].filter(Boolean).join(', '), kode_rs: rs.kode_rs ?? '' },
    pengguna: { nama: req.user.nama, username: req.user.username },
  });
});

// ---------------------------------------------------------------------------
// Kelola
// ---------------------------------------------------------------------------
router.get('/', KELOLA, async (_req, res) => {
  const ov = await semuaOverride();
  const status = (jenis, kode) => {
    const o = ov.get(`${jenis}:${kode}`);
    return { diubah: Boolean(o && Object.keys(o.nilai ?? {}).length), versi: o?.versi ?? 0, updated_at: o?.updated_at ?? null, updated_by_nama: o?.updated_by_nama ?? null };
  };
  ok(res, {
    dokumen: REGISTRI_DOKUMEN.map((d) => ({ kode: d.kode, nama: d.nama, kategori: d.kategori, komponen: d.komponen, ...status('DOKUMEN', d.kode) })),
    ekspor: registriEkspor().map((e) => ({ kode: e.kode, nama: e.nama, kategori: e.kategori, sumber: e.sumber, ...status('EKSPOR', e.kode) })),
  });
});

const SkemaSimpan = z.object({ nilai: z.record(z.string(), z.unknown()), versi: z.number().int().min(0).optional() });

/** Simpan override (atau hapus bila kosong) dengan kunci versi optimistik. */
async function simpan(req, jenis, kode, nilai, versiKlien) {
  const hasil = await transaction(async (conn) => {
    const row = await queryOne('SELECT versi FROM format_dokumen WHERE jenis = ? AND kode = ? FOR UPDATE', [jenis, kode], conn);
    const kini = row?.versi ?? 0;
    if (versiKlien !== undefined && versiKlien !== kini) {
      throw new AppError(409, 'KONFLIK_FORMAT', 'Format ini baru saja diubah pengguna lain. Muat ulang untuk melihat versi terbaru, lalu simpan lagi.');
    }
    if (!Object.keys(nilai).length) {
      if (row) await query('DELETE FROM format_dokumen WHERE jenis = ? AND kode = ?', [jenis, kode], conn);
      return { versi: 0 };
    }
    await query(
      `INSERT INTO format_dokumen (jenis, kode, nilai, versi, updated_by) VALUES (?, ?, ?, 1, ?)
       ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), versi = versi + 1, updated_by = VALUES(updated_by)`,
      [jenis, kode, JSON.stringify(nilai), req.user.id],
      conn,
    );
    return { versi: kini + 1 };
  });
  hapusCache();
  return hasil;
}

async function detailDokumen(kode) {
  const def = DOKUMEN.get(kode);
  if (!def) throw NotFound('Dokumen');
  const g = await getSetting('dokumen').catch(() => ({}));
  const o = await overrideDari('DOKUMEN', kode);
  return { definisi: def, bawaan: formatBawaan(def, g), override: o?.nilai ?? {}, efektif: formatEfektif(def, g, o?.nilai), versi: o?.versi ?? 0, updated_at: o?.updated_at ?? null, updated_by_nama: o?.updated_by_nama ?? null };
}

router.get('/dokumen/:kode', KELOLA, async (req, res) => ok(res, await detailDokumen(String(req.params.kode))));

router.put('/dokumen/:kode', KELOLA, async (req, res) => {
  const kode = String(req.params.kode);
  const def = DOKUMEN.get(kode);
  if (!def) throw NotFound('Dokumen');
  const body = SkemaSimpan.safeParse(req.body);
  if (!body.success) throw ValidationError(formatIssues(body.error.issues));
  const bersih = bersihkanOverrideDokumen(def, body.data.nilai);
  if (!bersih.ok) throw ValidationError(formatIssues(bersih.issues));
  await simpan(req, 'DOKUMEN', kode, bersih.data, body.data.versi);
  await audit(req, { aksi: 'UPDATE', entitas: 'format_dokumen', entitasId: `DOKUMEN:${kode}`, data: { dokumen: kode, nilai: bersih.data } });
  return ok(res, await detailDokumen(kode));
});

router.delete('/dokumen/:kode', KELOLA, async (req, res) => {
  const kode = String(req.params.kode);
  if (!DOKUMEN.get(kode)) throw NotFound('Dokumen');
  await simpan(req, 'DOKUMEN', kode, {}, undefined);
  await audit(req, { aksi: 'DELETE', entitas: 'format_dokumen', entitasId: `DOKUMEN:${kode}`, data: { dokumen: kode, reset: true } });
  return ok(res, await detailDokumen(kode));
});

// --- ekspor ----------------------------------------------------------------
async function detailEkspor(kode) {
  const e = entriEkspor(kode);
  if (!e) throw NotFound('Ekspor');
  const semua = kode === KODE_EKSPOR_SEMUA ? null : await overrideDari('EKSPOR', KODE_EKSPOR_SEMUA);
  const o = await overrideDari('EKSPOR', kode);
  // Bawaan per ekspor = default sistem + profil "_semua" (diubah di entri Default semua ekspor).
  const bawaan = kode === KODE_EKSPOR_SEMUA ? { ...EKSPOR_BAWAAN } : eksporEfektif(semua?.nilai, null);
  return { definisi: e, bawaan, override: o?.nilai ?? {}, efektif: await eksporEfektifDari(kode), versi: o?.versi ?? 0, updated_at: o?.updated_at ?? null, updated_by_nama: o?.updated_by_nama ?? null };
}

router.get('/ekspor/:kode', KELOLA, async (req, res) => ok(res, await detailEkspor(String(req.params.kode))));

router.get('/ekspor/:kode/kolom', KELOLA, async (req, res) => {
  const kode = String(req.params.kode);
  const e = entriEkspor(kode);
  if (!e) throw NotFound('Ekspor');
  const ds = Object.hasOwn(DATASETS, kode) ? DATASETS[kode] : null;
  if (!ds) return ok(res, e.kolom ?? []);
  if (ds.kolom) return ok(res, ds.kolom.map((c) => ({ key: c.key, header: c.header, format: c.format ?? null })));
  // Kolom otomatis (master): baca metadata kolom tanpa mengambil data.
  const { sql, params } = ds.build(ds.filter.parse({}), req.user, { depoScope: null });
  const [, fields] = await pool.query(`${sql} LIMIT 0`, params);
  return ok(res, fields.map((f) => f.name).filter((n) => !ds.hide?.has(n)).map((n) => ({ key: n, header: humanize(n), format: guessFormat(n) ?? null })));
});

router.put('/ekspor/:kode', KELOLA, async (req, res) => {
  const kode = String(req.params.kode);
  if (!entriEkspor(kode)) throw NotFound('Ekspor');
  const body = SkemaSimpan.safeParse(req.body);
  if (!body.success) throw ValidationError(formatIssues(body.error.issues));
  const bersih = bersihkanOverrideEkspor(kode, body.data.nilai);
  if (!bersih.ok) throw ValidationError(formatIssues(bersih.issues));
  await simpan(req, 'EKSPOR', kode, bersih.data, body.data.versi);
  await audit(req, { aksi: 'UPDATE', entitas: 'format_dokumen', entitasId: `EKSPOR:${kode}`, data: { ekspor: kode, nilai: bersih.data } });
  return ok(res, await detailEkspor(kode));
});

router.delete('/ekspor/:kode', KELOLA, async (req, res) => {
  const kode = String(req.params.kode);
  if (!entriEkspor(kode)) throw NotFound('Ekspor');
  await simpan(req, 'EKSPOR', kode, {}, undefined);
  await audit(req, { aksi: 'DELETE', entitas: 'format_dokumen', entitasId: `EKSPOR:${kode}`, data: { ekspor: kode, reset: true } });
  return ok(res, await detailEkspor(kode));
});

// --- profil (salin antar-RS) ----------------------------------------------
router.get('/profil', KELOLA, async (req, res) => {
  const ov = await semuaOverride();
  const dokumen = {};
  const ekspor = {};
  for (const [k, v] of ov) {
    const [jenis, kode] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
    (jenis === 'DOKUMEN' ? dokumen : ekspor)[kode] = v.nilai;
  }
  const rs = await getSetting('rumah_sakit').catch(() => ({}));
  await audit(req, { aksi: 'EKSPOR', entitas: 'format_dokumen', entitasId: 'PROFIL', data: { dokumen: Object.keys(dokumen).length, ekspor: Object.keys(ekspor).length } });
  return ok(res, { jenis: 'simrs-format-dokumen', versi_format: VERSI_PROFIL, dibuat: new Date().toISOString(), sumber_rs: rs.nama ?? '', dokumen, ekspor });
});

const SkemaImpor = z.object({
  mode: z.enum(['gabung', 'ganti']).default('gabung'),
  profil: z.object({
    jenis: z.literal('simrs-format-dokumen', { error: 'Berkas bukan profil Format Dokumen SIMRS' }),
    versi_format: z.number().int().max(VERSI_PROFIL, 'Versi profil lebih baru dari aplikasi ini'),
    dokumen: z.record(z.string(), z.unknown()).default({}),
    ekspor: z.record(z.string(), z.unknown()).default({}),
  }),
});

router.post('/profil', KELOLA, async (req, res) => {
  const p = SkemaImpor.safeParse(req.body);
  if (!p.success) throw ValidationError(formatIssues(p.error.issues));
  const { mode, profil } = p.data;
  const masuk = [];
  const dilewati = [];
  const galat = {};
  for (const [kode, nilai] of Object.entries(profil.dokumen)) {
    const def = DOKUMEN.get(kode);
    if (!def) {
      dilewati.push(`dokumen:${kode}`);
      continue;
    }
    const b = bersihkanOverrideDokumen(def, nilai);
    if (!b.ok) galat[`dokumen.${kode}`] = Object.values(formatIssues(b.issues)).join('; ');
    else masuk.push(['DOKUMEN', kode, b.data]);
  }
  for (const [kode, nilai] of Object.entries(profil.ekspor)) {
    if (!entriEkspor(kode)) {
      dilewati.push(`ekspor:${kode}`);
      continue;
    }
    const b = bersihkanOverrideEkspor(kode, nilai);
    if (!b.ok) galat[`ekspor.${kode}`] = Object.values(formatIssues(b.issues)).join('; ');
    else masuk.push(['EKSPOR', kode, b.data]);
  }
  if (Object.keys(galat).length) throw ValidationError(galat);
  await transaction(async (conn) => {
    if (mode === 'ganti') await query('DELETE FROM format_dokumen', [], conn);
    for (const [jenis, kode, nilai] of masuk) {
      if (!Object.keys(nilai).length) {
        await query('DELETE FROM format_dokumen WHERE jenis = ? AND kode = ?', [jenis, kode], conn);
        continue;
      }
      await query(
        `INSERT INTO format_dokumen (jenis, kode, nilai, versi, updated_by) VALUES (?, ?, ?, 1, ?)
         ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), versi = versi + 1, updated_by = VALUES(updated_by)`,
        [jenis, kode, JSON.stringify(nilai), req.user.id],
        conn,
      );
    }
  });
  hapusCache();
  await audit(req, { aksi: 'IMPOR', entitas: 'format_dokumen', entitasId: 'PROFIL', data: { mode, diterapkan: masuk.length, dilewati } });
  return ok(res, { diterapkan: masuk.length, dilewati });
});

export default { prefix: '/format-dokumen', router };
