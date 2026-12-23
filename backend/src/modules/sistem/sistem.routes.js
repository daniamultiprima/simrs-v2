/**
 * KONSOL SISTEM (khusus Super Admin) — /api/v1/sistem
 *
 *   GET    /sistem/integrasi                 daftar integrasi + status (rahasia disamarkan)
 *   PUT    /sistem/integrasi/:kode           simpan konfigurasi & kredensial (terenkripsi)
 *   POST   /sistem/integrasi/:kode/uji       uji koneksi
 *   GET    /sistem/integrasi-log             log panggilan bridging (filter kode, status, tanggal)
 *   GET    /sistem/menu                      semua menu (untuk editor)
 *   PATCH  /sistem/menu/:kode                ubah label / ikon / urutan / aktif
 *   POST   /sistem/menu                      tambah tautan kustom
 *   DELETE /sistem/menu/:kode                hapus tautan kustom
 *   POST   /sistem/menu/:kode/reset          kembalikan menu bawaan ke default
 *   GET    /sistem/info                      versi, uptime, status database
 */
import { assertUrlAman, INTEGRASI_LOKAL } from '../../core/url-guard.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { encryptSecret, decryptSecret, maskSecret } from '../../core/vault.js';
import { INTEGRASI_DEF, cekKonfigurasiIntegrasi, getIntegrasi, getTester, invalidateIntegrasi, logIntegrasi } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission, invalidateUserCache } from '../../middlewares/auth.js';
import { getAllMenus, invalidateMenuCache, syncMenus } from './menu.service.js';

export const sistemRouter = Router();
sistemRouter.use(requireAuth);

// =============================================================================
// INTEGRASI & KREDENSIAL
// =============================================================================

/** Bentuk aman untuk browser: rahasia hanya { terisi, pratinjau }. */
function publicIntegrasi(kode, row) {
  const def = INTEGRASI_DEF[kode];
  let rahasia = {};
  try {
    rahasia = row?.rahasia ? decryptSecret(row.rahasia) ?? {} : {};
  } catch {
    rahasia = {};
  }
  const konfigurasi = row?.konfigurasi ?? {};
  return {
    kode,
    nama: def.nama,
    deskripsi: def.deskripsi,
    kategori: def.kategori ?? null,
    // Path webhook untuk didaftarkan di dashboard provider (UI menggabungkannya dengan URL publik).
    webhook_path: def.webhook_path ?? null,
    // UI menyembunyikan tombol "Uji koneksi" bila adapter belum punya penguji
    // (mis. SITB/SIHA/SKDR/MPDN menunggu spesifikasi) — bukan "Koneksi gagal" yang menyesatkan.
    bisa_uji: Boolean(getTester(kode)),
    aktif: Boolean(row?.aktif),
    mode: row?.mode ?? 'DEV',
    uji_terakhir_at: row?.uji_terakhir_at ?? null,
    uji_status: row?.uji_status ?? null,
    updated_at: row?.updated_at ?? null,
    fields: def.fields.map((f) => ({
      ...f,
      nilai: f.rahasia ? undefined : konfigurasi[f.key] ?? '',
      terisi: f.rahasia ? Boolean(rahasia[f.key]) : undefined,
      pratinjau: f.rahasia ? maskSecret(rahasia[f.key]) : undefined,
    })),
  };
}

sistemRouter.get('/integrasi', requirePermission('sistem.integrasi'), async (_req, res) => {
  const rows = await query('SELECT * FROM integrasi');
  const byKode = Object.fromEntries(rows.map((r) => [r.kode, r]));
  return ok(res, Object.keys(INTEGRASI_DEF).map((k) => publicIntegrasi(k, byKode[k])));
});

const integrasiSchema = z.object({
  aktif: zx.bool(),
  mode: z.enum(['DEV', 'PROD']),
  konfigurasi: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).default({}),
  // Untuk setiap field rahasia: string baru = ganti, "" / tidak dikirim = pertahankan, null = hapus.
  rahasia: z.record(z.string(), z.string().max(2000).nullable()).default({}),
});

sistemRouter.put('/integrasi/:kode', requirePermission('sistem.integrasi'), validate({ body: integrasiSchema }), async (req, res) => {
  const kode = req.params.kode;
  const def = INTEGRASI_DEF[kode];
  if (!def) throw NotFound('Integrasi');

  const allowedCfg = new Set(def.fields.filter((f) => !f.rahasia).map((f) => f.key));
  const allowedSecret = new Set(def.fields.filter((f) => f.rahasia).map((f) => f.key));
  const konfigurasi = Object.fromEntries(Object.entries(req.body.konfigurasi).filter(([k]) => allowedCfg.has(k)));
  // Standar identitas (kode PPK BPJS, kode RS Kemenkes, NIK coder) — dinormalisasi atau ditolak dengan pesan jelas.
  const galatStandar = cekKonfigurasiIntegrasi(konfigurasi);
  if (Object.keys(galatStandar).length) {
    const label = (k) => def.fields.find((f) => f.key === k)?.label ?? k;
    throw BadRequest(Object.entries(galatStandar).map(([k, p]) => `${label(k)}: ${p}`).join('; '), Object.fromEntries(Object.entries(galatStandar).map(([k, p]) => [`konfigurasi.${k}`, p])));
  }
  for (const f of def.fields) {
    if (f.type === 'url' && konfigurasi[f.key] && !/^https?:\/\/[^\s]+$/i.test(String(konfigurasi[f.key]))) {
      throw BadRequest(`${f.label}: URL harus diawali http:// atau https://`);
    }
    // KEAMANAN (anti SSRF): tolak alamat metadata/terlarang; mode PROD wajib https & host publik
    // (kecuali integrasi yang memang berada di jaringan lokal RS, mis. E-Klaim).
    if (f.type === 'url' && konfigurasi[f.key]) {
      await assertUrlAman(konfigurasi[f.key], { label: f.label, mode: req.body.mode, izinkanPrivat: INTEGRASI_LOKAL.has(kode) });
    }
  }
  // SMTP: host bukan field URL, tetapi tetap dihubungi server → tolak alamat metadata/terlarang
  // (relay lokal RS tetap boleh). Pemeriksaan runtime ada di notifikasi/smtp.js.
  if (kode === 'SMTP') {
    const host = String(konfigurasi.host ?? '').trim();
    if (host) {
      if (!/^[A-Za-z0-9.-]+$|^\[?[0-9A-Fa-f:.]+\]?$/.test(host)) throw BadRequest('Host SMTP: isi nama host atau alamat IP saja (tanpa http://, port, atau garis miring)');
      await assertUrlAman(`http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}`, { label: 'Host SMTP', mode: req.body.mode, izinkanPrivat: true });
      konfigurasi.host = host;
    }
    if (konfigurasi.port != null && konfigurasi.port !== '') {
      const port = Number(konfigurasi.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw BadRequest('Port SMTP harus angka 1–65535');
      konfigurasi.port = port;
    }
  }

  const row = await queryOne('SELECT rahasia FROM integrasi WHERE kode = ?', [kode]);
  let rahasia = {};
  try {
    rahasia = row?.rahasia ? decryptSecret(row.rahasia) ?? {} : {};
  } catch {
    rahasia = {}; // APP_KEY berubah → kredensial lama tidak terbaca, wajib diisi ulang
  }
  for (const [k, v] of Object.entries(req.body.rahasia)) {
    if (!allowedSecret.has(k)) continue;
    if (v === null) delete rahasia[k];
    else if (v !== '') rahasia[k] = v.trim();
  }

  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia, updated_by) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), mode = VALUES(mode), konfigurasi = VALUES(konfigurasi),
       rahasia = VALUES(rahasia), updated_by = VALUES(updated_by)`,
    [kode, req.body.aktif ? 1 : 0, req.body.mode, JSON.stringify(konfigurasi), Object.keys(rahasia).length ? encryptSecret(rahasia) : null, req.user.id],
  );
  invalidateIntegrasi(kode);
  // Audit hanya mencatat NAMA field rahasia yang diubah, bukan nilainya.
  await audit(req, {
    aksi: 'UPDATE',
    entitas: 'integrasi',
    entitasId: kode,
    data: { aktif: req.body.aktif, mode: req.body.mode, konfigurasi, rahasia_diubah: Object.keys(req.body.rahasia).filter((k) => req.body.rahasia[k] !== '') },
  });
  return ok(res, publicIntegrasi(kode, await queryOne('SELECT * FROM integrasi WHERE kode = ?', [kode])));
});

sistemRouter.post('/integrasi/:kode/uji', requirePermission('sistem.integrasi'), async (req, res) => {
  const kode = req.params.kode;
  if (!INTEGRASI_DEF[kode]) throw NotFound('Integrasi');
  const tester = getTester(kode);
  if (!tester) throw BadRequest('Uji koneksi untuk integrasi ini belum tersedia');
  const cfg = await getIntegrasi(kode);
  const started = Date.now();
  let hasil;
  try {
    hasil = await tester(cfg);
  } catch (err) {
    hasil = { ok: false, pesan: err.message };
  }
  const status = `${hasil.ok ? 'OK' : 'GAGAL'}: ${String(hasil.pesan ?? '').slice(0, 230)}`;
  await query('UPDATE integrasi SET uji_terakhir_at = NOW(), uji_status = ? WHERE kode = ?', [status, kode]);
  await logIntegrasi({ kode, method: 'TEST', endpoint: 'uji-koneksi', kodeRespon: hasil.ok ? 'OK' : 'GAGAL', pesan: hasil.pesan, durasiMs: Date.now() - started, penggunaId: req.user.id });
  return ok(res, { ...hasil, durasi_ms: Date.now() - started });
});

sistemRouter.get('/integrasi-log', requirePermission('sistem.integrasi'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'l.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (req.query.kode) {
    where.push('l.kode = ?');
    params.push(String(req.query.kode));
  }
  if (req.query.gagal === 'true') where.push("(l.status_http >= 400 OR l.kode_respon NOT IN ('200','OK','1'))");
  if (req.query.tanggal) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.tanggal))) throw BadRequest('Format tanggal YYYY-MM-DD');
    where.push('l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(String(req.query.tanggal), String(req.query.tanggal));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`SELECT l.*, u.nama AS pengguna_nama FROM integrasi_log l LEFT JOIN pengguna u ON u.id = l.pengguna_id ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM integrasi_log l ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

// =============================================================================
// MENU
// =============================================================================
sistemRouter.get('/menu', requirePermission('sistem.menu'), async (_req, res) => ok(res, await getAllMenus()));

/** Tautan menu: path internal "/..." (bukan "//host" / "/\host" yang dibaca browser sebagai situs lain) atau http(s)://. */
const TAUTAN_MENU = /^(\/(?![/\\])[^\s]*|https?:\/\/[^\s]+)$/;
const MENU_WAJIB_TAMPIL = new Set(['sistem', 'grp.sistem']);

const menuPatch = z.object({
  label: zx.str(100),
  ikon: zx.optStr(60),
  urutan: zx.num(z.number().int().min(0).max(9999)),
  aktif: zx.bool(),
  induk_kode: zx.optStr(60),
  href: zx.optStr(255),
});

function refreshMenus() {
  invalidateMenuCache();
  invalidateUserCache(); // menu efektif pengguna ikut dihitung ulang
}

sistemRouter.patch('/menu/:kode', requirePermission('sistem.menu'), validate({ body: partialUpdate(menuPatch) }), async (req, res) => {
  const m = await queryOne('SELECT * FROM menu WHERE kode = ?', [req.params.kode]);
  if (!m) throw NotFound('Menu');
  const b = req.body;
  // Struktur menu bawaan (href, induk) mengikuti kode program; hanya tampilan yang boleh diubah.
  if (m.is_sistem && (b.href !== undefined || b.induk_kode !== undefined)) throw BadRequest('Tautan & induk menu bawaan tidak dapat diubah');
  if (b.href && !TAUTAN_MENU.test(b.href)) throw BadRequest('Tautan harus diawali "/" atau http(s)://');
  // Konsol Super Admin satu-satunya jalan ke editor menu ini — jangan sampai ikut tersembunyi.
  if (b.aktif === false && MENU_WAJIB_TAMPIL.has(m.kode)) throw BadRequest('Grup/menu Konsol Super Admin tidak dapat disembunyikan (jalan satu-satunya ke editor menu)');
  // Induk tautan kustom harus GRUP (tanpa href) & bukan dirinya sendiri — sama dengan aturan POST.
  if (b.induk_kode) {
    if (b.induk_kode === m.kode) throw BadRequest('Induk menu tidak boleh dirinya sendiri');
    if (!(await queryOne('SELECT kode FROM menu WHERE kode = ? AND href IS NULL', [b.induk_kode]))) throw BadRequest('Induk harus berupa grup menu');
  }
  const entries = Object.entries(b).filter(([, v]) => v !== undefined);
  if (entries.length) {
    // Hanya urutan yang digeser → tandai urutan_diubah saja; label/ikon tetap mengikuti kode program.
    const penanda = entries.every(([k]) => k === 'urutan') ? 'urutan_diubah = 1' : 'is_diubah = 1';
    await query(`UPDATE menu SET ${entries.map(([k]) => `${k} = ?`).join(', ')}, ${penanda} WHERE kode = ?`, [...entries.map(([, v]) => (typeof v === 'boolean' ? (v ? 1 : 0) : v)), m.kode]);
    refreshMenus();
    await audit(req, { aksi: 'UPDATE', entitas: 'menu', entitasId: m.kode, data: b });
  }
  return ok(res, await queryOne('SELECT * FROM menu WHERE kode = ?', [m.kode]));
});

const menuCustom = z.object({
  kode: z.string().trim().regex(/^[a-z0-9.-]{2,60}$/, 'huruf kecil, angka, titik, strip'),
  induk_kode: zx.optStr(60),
  label: zx.str(100),
  ikon: zx.optStr(60),
  href: z.string().trim().regex(TAUTAN_MENU, 'Diawali "/" (halaman aplikasi) atau http(s)://').optional(),
  eksternal: zx.bool().default(false),
  urutan: zx.numOr(100, z.number().int().min(0).max(9999)),
  izin: z.array(z.string()).nullable().optional(),
});

sistemRouter.post('/menu', requirePermission('sistem.menu'), validate({ body: menuCustom }), async (req, res) => {
  const b = req.body;
  if (await queryOne('SELECT kode FROM menu WHERE kode = ?', [`kustom.${b.kode}`])) throw Conflict('Kode menu sudah dipakai');
  if (b.induk_kode && !(await queryOne('SELECT kode FROM menu WHERE kode = ? AND href IS NULL', [b.induk_kode]))) throw BadRequest('Induk harus berupa grup menu');
  await query(
    'INSERT INTO menu (kode, induk_kode, label, ikon, href, izin, urutan, eksternal, is_sistem, is_diubah) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1)',
    [`kustom.${b.kode}`, b.induk_kode ?? null, b.label, b.ikon ?? null, b.href ?? null, b.izin?.length ? JSON.stringify(b.izin) : null, b.urutan, b.eksternal ? 1 : 0],
  );
  refreshMenus();
  await audit(req, { aksi: 'CREATE', entitas: 'menu', entitasId: `kustom.${b.kode}`, data: b });
  return created(res, await queryOne('SELECT * FROM menu WHERE kode = ?', [`kustom.${b.kode}`]));
});

sistemRouter.delete('/menu/:kode', requirePermission('sistem.menu'), async (req, res) => {
  const m = await queryOne('SELECT is_sistem FROM menu WHERE kode = ?', [req.params.kode]);
  if (!m) throw NotFound('Menu');
  if (m.is_sistem) throw BadRequest('Menu bawaan tidak bisa dihapus — nonaktifkan saja');
  await query('UPDATE menu SET induk_kode = NULL WHERE induk_kode = ?', [req.params.kode]);
  await query('DELETE FROM menu WHERE kode = ?', [req.params.kode]);
  refreshMenus();
  await audit(req, { aksi: 'DELETE', entitas: 'menu', entitasId: req.params.kode });
  return ok(res, { kode: req.params.kode });
});

sistemRouter.post('/menu/:kode/reset', requirePermission('sistem.menu'), async (req, res) => {
  const r = await query('UPDATE menu SET is_diubah = 0, urutan_diubah = 0, aktif = 1 WHERE kode = ? AND is_sistem = 1', [req.params.kode]);
  if (!r.affectedRows) throw NotFound('Menu bawaan');
  await syncMenus();
  refreshMenus();
  return ok(res, await queryOne('SELECT * FROM menu WHERE kode = ?', [req.params.kode]));
});

// =============================================================================
// INFO SISTEM
// =============================================================================
const startedAt = Date.now();
sistemRouter.get('/info', requirePermission('sistem.kelola'), async (_req, res) => {
  const [db] = await query('SELECT VERSION() AS versi, @@session.time_zone AS zona');
  const [migr] = await query('SELECT COUNT(*) AS n, MAX(nama) AS terakhir FROM _migrasi');
  return ok(res, {
    node: process.version,
    uptime_detik: Math.round((Date.now() - startedAt) / 1000),
    memori_mb: Math.round(process.memoryUsage().rss / 1048576),
    database: db,
    migrasi: migr,
  });
});
