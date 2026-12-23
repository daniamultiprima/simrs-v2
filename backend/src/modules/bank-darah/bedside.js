/**
 * TRANSFUSI DI SAMPING PASIEN (closed-loop, N3-14) — /api/v1/bank-darah/samping-pasien
 *
 *   GET  /samping-pasien/aturan                     aturan verifikasi (wajib, batas waktu, interval observasi)
 *   PUT  /samping-pasien/aturan                     ubah aturan (transfusi.kelola)
 *   GET  /samping-pasien/worklist?unit_id=          kantong diserahkan/berlangsung di ruangan (+ selesai 24 jam)
 *   GET  /samping-pasien/cari?scan=                 pindai gelang → transfusi milik pasien tersebut
 *   GET  /samping-pasien/transfusi/:id              detail: kantong, pasien, prasyarat, jadwal observasi, log verifikasi
 *   POST /samping-pasien/transfusi/:id/cek          pindai gelang + kantong (uji, tanpa mengubah status) — tercatat
 *   POST /samping-pasien/transfusi/:id/mulai        pindai ulang + petugas kedua (username & password) → BERLANGSUNG
 *
 * Observasi TTV, selesai, dan reaksi transfusi memakai endpoint bank darah yang sudah ada
 * (POST /bank-darah/transfusi/:id/observasi | selesai | reaksi — izin darah.minta) agar tidak ada
 * dua jalur pencatatan. Bila aturan `wajib_verifikasi` aktif (bawaan), POST /bank-darah/transfusi/:id/mulai
 * ditolak (darah.service.js) sehingga transfusi HANYA dapat dimulai lewat verifikasi di sini.
 *
 * Petugas kedua (double-check) diautentikasi ulang dengan username + password akunnya sendiri
 * (kebijakan penguncian akun yang sama dengan login berlaku: salah password berulang → akun terkunci),
 * harus akun berbeda dari pelaksana, aktif, dan memiliki izin transfusi.verifikasi. Password tidak
 * pernah disimpan atau ditulis ke log/audit.
 */
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, NotFound } from '../../core/errors.js';
import { maskPribadi } from '../../core/mask.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission, loadUser, invalidateUserCache } from '../../middlewares/auth.js';
import { getKunjungan, assertAksesKunjungan, assertKunjunganAktif, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { getKebijakan } from '../auth/password-policy.js';
import { verifyPassword } from '../auth/auth.service.js';
import { periksaBedside, jadwalObservasi, tandaReaksi } from './bedside.rules.js';

export const bedsideRouter = Router();
bedsideRouter.use(requireAuth);

const LIHAT = requirePermission('transfusi.lihat', 'transfusi.verifikasi', 'transfusi.kelola');
const VERIF = requirePermission('transfusi.verifikasi');
const KELOLA = requirePermission('transfusi.kelola');

const ATURAN_BAWAAN = { wajib_verifikasi: 1, batas_mulai_menit: 30, batas_crossmatch_jam: 72, maks_durasi_jam: 4, interval_obs_menit: 60 };

/** Aturan verifikasi (baris id=1; bawaan aman bila belum ada). */
export async function getAturanBedside(conn) {
  const r = await queryOne('SELECT wajib_verifikasi, batas_mulai_menit, batas_crossmatch_jam, maks_durasi_jam, interval_obs_menit, updated_at FROM darah_bedside_aturan WHERE id = 1', [], conn);
  return r ? { ...r, wajib_verifikasi: Number(r.wajib_verifikasi), maks_durasi_jam: Number(r.maks_durasi_jam) } : { ...ATURAN_BAWAAN };
}

// ---- Akses -------------------------------------------------------------------------
async function aksesTransfusi(req, tid, aksi = 'BACA') {
  const t = await queryOne('SELECT dp.kunjungan_id FROM darah_transfusi t JOIN darah_permintaan dp ON dp.id = t.permintaan_id WHERE t.id = ?', [tid]);
  if (!t) throw NotFound('Transfusi');
  // TULIS: kunjungan masih aktif / masa tenggang; aturan unit, pasien rahasia & log akses RM berlaku.
  const k = aksi === 'TULIS' ? await assertKunjunganAktif(t.kunjungan_id) : await getKunjungan(t.kunjungan_id);
  await assertAksesKunjungan(req.user, k, { aksi, req, sumber: 'Transfusi di samping pasien' });
  return t.kunjungan_id;
}

// ---- Konteks pemeriksaan ---------------------------------------------------------------
/**
 * Muat seluruh data yang dibutuhkan periksaBedside. `kunci` = kunci baris transfusi & kantong
 * (FOR UPDATE) — wajib di dalam transaksi mulai.
 */
async function muatKonteks(conn, tid, { kunci = false } = {}) {
  const t = await queryOne(
    `SELECT t.*, dp.kunjungan_id, dp.no_permintaan, dp.golongan_pasien, dp.rhesus_pasien, dp.unit_id AS permintaan_unit_id,
            dk.jenis AS komponen_jenis, dk.perlu_crossmatch, dk.kode AS komponen_kode, dk.nama AS komponen_nama
       FROM darah_transfusi t JOIN darah_permintaan dp ON dp.id = t.permintaan_id JOIN darah_komponen dk ON dk.id = dp.komponen_id
      WHERE t.id = ? ${kunci ? 'FOR UPDATE OF t' : ''}`,
    [tid],
    conn,
  );
  if (!t) throw NotFound('Transfusi');
  const kantong = await queryOne(
    `SELECT id, no_kantong, golongan, rhesus, volume_ml, tgl_kedaluwarsa, status, permintaan_id, lolos_imltd FROM darah_kantong WHERE id = ? ${kunci ? 'FOR UPDATE' : ''}`,
    [t.kantong_id],
    conn,
  );
  const [kunjungan, crossmatch, pra, aturan] = await Promise.all([
    queryOne(
      `SELECT k.id, k.no_registrasi, k.pasien_id, k.status, p.no_rm, p.nama, p.jenis_kelamin, p.tanggal_lahir, p.golongan_darah, p.rhesus
         FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?`,
      [t.kunjungan_id],
      conn,
    ),
    t.crossmatch_id ? queryOne('SELECT id, hasil, diperiksa_at FROM darah_crossmatch WHERE id = ?', [t.crossmatch_id], conn) : null,
    queryOne("SELECT id FROM darah_transfusi_obs WHERE transfusi_id = ? AND fase = 'PRA' LIMIT 1", [tid], conn),
    getAturanBedside(conn),
  ]);
  return { t, kantong, kunjungan, crossmatch, adaTtvPra: Boolean(pra), aturan };
}

function jalankanPeriksa(ctx, { scanGelang, scanKantong, tahap }) {
  return periksaBedside({
    scanGelang,
    scanKantong,
    tahap,
    pasien: { no_rm: ctx.kunjungan.no_rm, golongan_darah: ctx.kunjungan.golongan_darah, rhesus: ctx.kunjungan.rhesus },
    kunjungan: { no_registrasi: ctx.kunjungan.no_registrasi },
    permintaan: { golongan_pasien: ctx.t.golongan_pasien, rhesus_pasien: ctx.t.rhesus_pasien, komponen_jenis: ctx.t.komponen_jenis, perlu_crossmatch: ctx.t.perlu_crossmatch },
    transfusi: ctx.t,
    kantong: ctx.kantong,
    crossmatch: ctx.crossmatch,
    adaTtvPra: ctx.adaTtvPra,
    aturan: ctx.aturan,
  });
}

async function catatVerifikasi(conn, { tid, tahap, hasil, metode, scanGelang, scanKantong, pemeriksaan, alasan, petugas1, petugas2Id, petugas2Username }) {
  const r = await query(
    `INSERT INTO darah_bedside_verifikasi (transfusi_id, tahap, hasil, metode, scan_gelang, scan_kantong, pemeriksaan, alasan, petugas1_id, petugas2_id, petugas2_username)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [tid, tahap, hasil, metode, scanGelang?.slice(0, 64) ?? null, scanKantong?.slice(0, 80) ?? null, JSON.stringify(pemeriksaan), alasan?.slice(0, 500) ?? null, petugas1, petugas2Id ?? null, petugas2Username?.slice(0, 60) ?? null],
    conn,
  );
  return r.insertId;
}

// ---- Autentikasi petugas kedua ------------------------------------------------------------
const DUMMY_HASH = bcrypt.hashSync('dummy-password-petugas-kedua', 10);

/** Sama persis dengan verifikasi login (bcrypt, MD5 v1 terbungkus bcrypt, MD5 polos masa transisi). */
async function cocokPassword(plain, stored) {
  return (await verifyPassword(plain, stored)).valid;
}

/**
 * Autentikasi ulang petugas kedua. Tidak pernah melempar karena password salah — hasilnya
 * menjadi butir pemeriksaan "PETUGAS2" (tercatat di log verifikasi).
 * @returns {Promise<{ ok:true, user:object } | { ok:false, pesan:string, terkunci?:boolean }>}
 */
export async function autentikasiPetugas2(petugas1, username, password) {
  const row = await queryOne('SELECT id, password_hash, aktif, terkunci_sampai FROM pengguna WHERE username = ? AND deleted_at IS NULL', [username]);
  if (!row) {
    await bcrypt.compare(password, DUMMY_HASH); // samakan waktu respons (cegah tebak username)
    return { ok: false, pesan: 'Username atau password petugas kedua salah' };
  }
  if (Number(row.id) === Number(petugas1.id)) return { ok: false, pesan: 'Petugas kedua harus orang yang berbeda dari petugas pelaksana (double-check)' };
  if (row.terkunci_sampai && new Date(row.terkunci_sampai) > new Date()) {
    return { ok: false, terkunci: true, pesan: 'Akun petugas kedua terkunci sementara karena terlalu banyak salah password' };
  }
  if (!(await cocokPassword(password, row.password_hash))) {
    // Penguncian akun sama dengan login (atomik, dihitung di database).
    const { maks_gagal_login: MAKS, kunci_menit: MENIT } = await getKebijakan();
    await query(
      `UPDATE pengguna SET terkunci_sampai = IF(gagal_login + 1 >= ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), NULL),
                           gagal_login = IF(gagal_login + 1 >= ?, 0, gagal_login + 1) WHERE id = ?`,
      [MAKS, MENIT, MAKS, row.id],
    );
    return { ok: false, pesan: 'Username atau password petugas kedua salah' };
  }
  if (!row.aktif) return { ok: false, pesan: 'Akun petugas kedua nonaktif' };
  await query('UPDATE pengguna SET gagal_login = 0 WHERE id = ? AND gagal_login > 0', [row.id]);
  invalidateUserCache(row.id);
  const u = await loadUser(row.id);
  if (!u || !hasPermission(u.izin, 'transfusi.verifikasi')) return { ok: false, pesan: 'Petugas kedua tidak berwenang memverifikasi transfusi (izin transfusi.verifikasi)' };
  return { ok: true, user: u };
}

// =============================================================================
// ATURAN
// =============================================================================
bedsideRouter.get('/aturan', LIHAT, async (_req, res) => ok(res, await getAturanBedside()));

const aturanSchema = z.object({
  wajib_verifikasi: zx.bool(),
  batas_mulai_menit: zx.optNum(z.number().int('Harus bilangan bulat').min(5, 'Minimal 5 menit').max(240, 'Maksimal 240 menit')).default(null),
  batas_crossmatch_jam: zx.optNum(z.number().int('Harus bilangan bulat').min(1, 'Minimal 1 jam').max(168, 'Maksimal 168 jam')).default(null),
  maks_durasi_jam: zx.num(z.number().min(1, 'Minimal 1 jam').max(12, 'Maksimal 12 jam')),
  interval_obs_menit: zx.num(z.number().int('Harus bilangan bulat').min(15, 'Minimal 15 menit').max(240, 'Maksimal 240 menit')),
});
bedsideRouter.put('/aturan', KELOLA, validate({ body: aturanSchema }), async (req, res) => {
  const b = req.body;
  await query(
    `INSERT INTO darah_bedside_aturan (id, wajib_verifikasi, batas_mulai_menit, batas_crossmatch_jam, maks_durasi_jam, interval_obs_menit, updated_by)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE wajib_verifikasi = VALUES(wajib_verifikasi), batas_mulai_menit = VALUES(batas_mulai_menit), batas_crossmatch_jam = VALUES(batas_crossmatch_jam),
       maks_durasi_jam = VALUES(maks_durasi_jam), interval_obs_menit = VALUES(interval_obs_menit), updated_by = VALUES(updated_by)`,
    [b.wajib_verifikasi ? 1 : 0, b.batas_mulai_menit ?? null, b.batas_crossmatch_jam ?? null, b.maks_durasi_jam, b.interval_obs_menit, req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'darah_bedside_aturan', entitasId: 1, data: b });
  return ok(res, await getAturanBedside());
});

// =============================================================================
// WORKLIST & PENCARIAN GELANG
// =============================================================================
const WORKLIST_SQL = `
  SELECT t.id, t.status, t.diserahkan_at, t.mulai_at, t.selesai_at, t.reaksi, t.permintaan_id, t.verifikasi_id,
         kt.no_kantong, kt.golongan, kt.rhesus, kt.volume_ml, kt.tgl_kedaluwarsa,
         dp.no_permintaan, dp.unit_id, u.nama AS unit_nama, dk.kode AS komponen_kode, dk.nama AS komponen_nama,
         k.id AS kunjungan_id, k.no_registrasi, p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir,
         (SELECT COUNT(*) FROM darah_transfusi_obs o WHERE o.transfusi_id = t.id) AS jumlah_obs,
         (SELECT MAX(o.waktu) FROM darah_transfusi_obs o WHERE o.transfusi_id = t.id) AS obs_terakhir
    FROM darah_transfusi t
    JOIN darah_permintaan dp ON dp.id = t.permintaan_id
    JOIN darah_kantong kt ON kt.id = t.kantong_id
    JOIN darah_komponen dk ON dk.id = dp.komponen_id
    JOIN kunjungan k ON k.id = dp.kunjungan_id
    JOIN pasien p ON p.id = k.pasien_id
    JOIN unit u ON u.id = dp.unit_id`;
const WORKLIST_STATUS = "(t.status IN ('DISERAHKAN','BERLANGSUNG') OR (t.status IN ('SELESAI','DIHENTIKAN') AND t.selesai_at >= NOW() - INTERVAL 24 HOUR))";
const WORKLIST_ORDER = "ORDER BY FIELD(t.status,'BERLANGSUNG','DISERAHKAN','DIHENTIKAN','SELESAI'), t.diserahkan_at LIMIT 200";

bedsideRouter.get('/worklist', LIHAT, validate({ query: z.object({ unit_id: zx.optId() }) }), async (req, res) => {
  const where = [WORKLIST_STATUS, 'p.is_rahasia = 0'];
  const params = [];
  if (isUnitRestricted(req.user)) {
    const units = req.user.unitIds.map(Number);
    where.push('(dp.unit_id IN (?) OR k.unit_id IN (?))');
    params.push(units, units);
  }
  if (req.validQuery.unit_id) {
    where.push('dp.unit_id = ?');
    params.push(req.validQuery.unit_id);
  }
  // Pasien rahasia tidak tampil di worklist bersama; dibuka lewat pindai gelang (aturan break-the-glass berlaku).
  const rows = await query(`${WORKLIST_SQL} WHERE ${where.join(' AND ')} ${WORKLIST_ORDER}`, params);
  return ok(res, maskPribadi(rows, req.user));
});

/** Kandidat No. RM dari hasil pindai: apa adanya + bentuk angka ber-nol di depan (gelang lama). */
function kandidatRm(scan) {
  const s = scan.trim().toUpperCase();
  const out = new Set([s]);
  if (/^\d+$/.test(s)) {
    const n = s.replace(/^0+/, '') || '0';
    for (let len = n.length; len <= 12; len += 1) out.add(n.padStart(len, '0'));
  }
  return [...out];
}

bedsideRouter.get('/cari', VERIF, validate({ query: z.object({ scan: zx.str(64, 'Pindai gelang pasien') }) }), async (req, res) => {
  const scan = req.validQuery.scan;
  const pasien = await queryOne(
    `SELECT p.id FROM pasien p WHERE p.deleted_at IS NULL AND p.no_rm IN (?)
     UNION SELECT k.pasien_id FROM kunjungan k WHERE k.no_registrasi = ? LIMIT 1`,
    [kandidatRm(scan), scan.trim().toUpperCase()],
  );
  if (!pasien) throw NotFound('Pasien dengan gelang tersebut');
  const rows = await query(`${WORKLIST_SQL} WHERE ${WORKLIST_STATUS} AND p.id = ? ${WORKLIST_ORDER}`, [pasien.id]);
  const out = [];
  let ditolak = null;
  for (const kid of [...new Set(rows.map((r) => r.kunjungan_id))]) {
    try {
      await assertAksesKunjungan(req.user, await getKunjungan(kid), { req, sumber: 'Transfusi di samping pasien (pindai gelang)' });
      out.push(...rows.filter((r) => r.kunjungan_id === kid));
    } catch (err) {
      ditolak = err;
    }
  }
  if (!out.length && ditolak) throw ditolak;
  return ok(res, maskPribadi(out, req.user));
});

// =============================================================================
// DETAIL
// =============================================================================
bedsideRouter.get('/transfusi/:id', LIHAT, async (req, res) => {
  const tid = paramId(req);
  await aksesTransfusi(req, tid);
  const ctx = await muatKonteks(undefined, tid);
  const [obs, log] = await Promise.all([
    query('SELECT o.*, u.nama AS petugas_nama FROM darah_transfusi_obs o LEFT JOIN pengguna u ON u.id = o.created_by WHERE o.transfusi_id = ? ORDER BY o.waktu, o.id', [tid]),
    query(
      `SELECT v.id, v.tahap, v.hasil, v.metode, v.pemeriksaan, v.alasan, v.created_at, u1.nama AS petugas1_nama, u2.nama AS petugas2_nama, v.petugas2_username
         FROM darah_bedside_verifikasi v JOIN pengguna u1 ON u1.id = v.petugas1_id LEFT JOIN pengguna u2 ON u2.id = v.petugas2_id
        WHERE v.transfusi_id = ? ORDER BY v.id DESC LIMIT 50`,
      [tid],
    ),
  ]);
  const pra = obs.find((o) => o.fase === 'PRA') ?? null;
  const pratinjau = jalankanPeriksa(ctx, { scanGelang: '', scanKantong: '', tahap: 'CEK' });
  const pelaksana = ctx.t.pelaksana_by ? await queryOne('SELECT nama FROM pengguna WHERE id = ?', [ctx.t.pelaksana_by]) : null;
  const pemeriksa2 = ctx.t.pemeriksa2_by ? await queryOne('SELECT nama FROM pengguna WHERE id = ?', [ctx.t.pemeriksa2_by]) : null;
  return ok(res, maskPribadi({
    id: tid,
    status: ctx.t.status,
    permintaan_id: ctx.t.permintaan_id,
    no_permintaan: ctx.t.no_permintaan,
    komponen_kode: ctx.t.komponen_kode,
    komponen_nama: ctx.t.komponen_nama,
    diserahkan_at: ctx.t.diserahkan_at,
    penerima: ctx.t.penerima,
    mulai_at: ctx.t.mulai_at,
    selesai_at: ctx.t.selesai_at,
    volume_masuk_ml: ctx.t.volume_masuk_ml,
    reaksi: Boolean(ctx.t.reaksi),
    reaksi_jenis: ctx.t.reaksi_jenis,
    reaksi_gejala: ctx.t.reaksi_gejala,
    reaksi_tindakan: ctx.t.reaksi_tindakan,
    pelaksana_nama: pelaksana?.nama ?? null,
    pemeriksa2_nama: pemeriksa2?.nama ?? null,
    verifikasi_id: ctx.t.verifikasi_id,
    kantong: ctx.kantong,
    pasien: { id: ctx.kunjungan.pasien_id, no_rm: ctx.kunjungan.no_rm, nama: ctx.kunjungan.nama, jenis_kelamin: ctx.kunjungan.jenis_kelamin, tanggal_lahir: ctx.kunjungan.tanggal_lahir, golongan_bdrs: ctx.t.golongan_pasien, rhesus_bdrs: ctx.t.rhesus_pasien },
    kunjungan: { id: ctx.kunjungan.id, no_registrasi: ctx.kunjungan.no_registrasi, status: ctx.kunjungan.status },
    crossmatch: ctx.crossmatch,
    aturan: ctx.aturan,
    // Prasyarat selain pindai gelang/kantong (status, golongan, kedaluwarsa, crossmatch, waktu).
    prasyarat: pratinjau.pemeriksaan.filter((c) => !['PASIEN', 'KANTONG'].includes(c.kode)),
    peringatan: pratinjau.peringatan,
    observasi: obs.map((o) => ({ ...o, tanda_reaksi: o.fase === 'PRA' ? [] : tandaReaksi(pra, o) })),
    ...jadwalObservasi(ctx.t, obs, ctx.aturan),
    verifikasi: log,
  }, req.user));
});

// =============================================================================
// CEK & MULAI
// =============================================================================
const pindaiSchema = {
  scan_gelang: zx.str(64, 'Pindai gelang pasien'),
  scan_kantong: zx.str(80, 'Pindai label kantong darah'),
  metode: z.enum(['PINDAI', 'KETIK']).default('PINDAI'),
};

bedsideRouter.post('/transfusi/:id/cek', VERIF, validate({ body: z.object(pindaiSchema) }), async (req, res) => {
  const tid = paramId(req);
  await aksesTransfusi(req, tid, 'TULIS');
  const ctx = await muatKonteks(undefined, tid);
  const h = jalankanPeriksa(ctx, { scanGelang: req.body.scan_gelang, scanKantong: req.body.scan_kantong, tahap: 'CEK' });
  const vid = await catatVerifikasi(undefined, {
    tid, tahap: 'CEK', hasil: h.lolos ? 'LOLOS' : 'GAGAL', metode: req.body.metode, scanGelang: req.body.scan_gelang, scanKantong: req.body.scan_kantong,
    pemeriksaan: h.pemeriksaan, alasan: h.alasan, petugas1: req.user.id,
  });
  if (!h.lolos) await audit(req, { aksi: 'VERIFY', entitas: 'darah_transfusi', entitasId: tid, data: { tahap: 'CEK', hasil: 'GAGAL', alasan: h.alasan } });
  return ok(res, { verifikasi_id: vid, ...h });
});

const mulaiSchema = z.object({
  ...pindaiSchema,
  petugas2_username: zx.str(60, 'Username petugas kedua wajib diisi'),
  petugas2_password: z.string({ error: 'Password petugas kedua wajib diisi' }).min(1, 'Password petugas kedua wajib diisi').max(200),
});

bedsideRouter.post('/transfusi/:id/mulai', VERIF, validate({ body: mulaiSchema }), async (req, res) => {
  const tid = paramId(req);
  await aksesTransfusi(req, tid, 'TULIS');
  const b = req.body;
  const p2 = await autentikasiPetugas2(req.user, b.petugas2_username, b.petugas2_password);

  const hasil = await transaction(async (conn) => {
    const ctx = await muatKonteks(conn, tid, { kunci: true });
    const h = jalankanPeriksa(ctx, { scanGelang: b.scan_gelang, scanKantong: b.scan_kantong, tahap: 'MULAI' });
    h.pemeriksaan.push({ kode: 'PETUGAS2', label: 'Verifikasi petugas kedua', ok: p2.ok, pesan: p2.ok ? `Diverifikasi ${p2.user.nama}` : p2.pesan });
    if (!p2.ok) {
      h.lolos = false;
      h.alasan = [h.alasan, p2.pesan].filter(Boolean).join(' · ').slice(0, 500);
    }
    if (!h.lolos) return { ...h, kunjunganId: ctx.t.kunjungan_id, permintaanId: ctx.t.permintaan_id };
    const vid = await catatVerifikasi(conn, {
      tid, tahap: 'MULAI', hasil: 'LOLOS', metode: b.metode, scanGelang: b.scan_gelang, scanKantong: b.scan_kantong,
      pemeriksaan: h.pemeriksaan, alasan: null, petugas1: req.user.id, petugas2Id: p2.user.id, petugas2Username: b.petugas2_username,
    });
    const r = await query(
      "UPDATE darah_transfusi SET status = 'BERLANGSUNG', mulai_at = NOW(), pelaksana_by = ?, verifikasi_id = ?, pemeriksa2_by = ? WHERE id = ? AND status = 'DISERAHKAN'",
      [req.user.id, vid, p2.user.id, tid],
      conn,
    );
    if (!r.affectedRows) throw new AppError(409, 'CONFLICT', 'Transfusi sudah dimulai oleh petugas lain');
    return { ...h, verifikasi_id: vid, permintaanId: ctx.t.permintaan_id };
  });

  if (!hasil.lolos) {
    await catatVerifikasi(undefined, {
      tid, tahap: 'MULAI', hasil: 'GAGAL', metode: b.metode, scanGelang: b.scan_gelang, scanKantong: b.scan_kantong,
      pemeriksaan: hasil.pemeriksaan, alasan: hasil.alasan, petugas1: req.user.id, petugas2Id: p2.ok ? p2.user.id : null, petugas2Username: b.petugas2_username,
    });
    await audit(req, { aksi: 'VERIFY', entitas: 'darah_transfusi', entitasId: tid, data: { tahap: 'MULAI', hasil: 'GAGAL', alasan: hasil.alasan, petugas2: b.petugas2_username } });
    if (p2.terkunci) throw new AppError(423, 'LOCKED', p2.pesan, { pemeriksaan: hasil.pemeriksaan });
    throw new AppError(409, 'VERIFIKASI_GAGAL', `Transfusi TIDAK BOLEH dimulai: ${hasil.alasan}`, { pemeriksaan: hasil.pemeriksaan });
  }
  await audit(req, { aksi: 'UPDATE', entitas: 'darah_transfusi', entitasId: tid, data: { status: 'BERLANGSUNG', verifikasi_id: hasil.verifikasi_id, petugas2: p2.user.id } });
  return ok(res, { verifikasi_id: hasil.verifikasi_id, lolos: true, pemeriksaan: hasil.pemeriksaan, peringatan: hasil.peringatan });
});

