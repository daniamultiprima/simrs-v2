/**
 * CUTI & LEMBUR — /api/v1/sdm/cuti, /api/v1/sdm/lembur
 *
 * Alur: pengajuan (pegawai sendiri / petugas SDM) → persetujuan atasan berjenjang
 * (core/hierarki.js: atasan langsung s.d. 6 tingkat, atau pejabat lebih tinggi
 * ber-izin sdm.setujui) → saldo cuti / upah lembur diperbarui.
 * Pemohon TIDAK boleh menyetujui pengajuannya sendiri.
 *
 * Cuti tahunan (UU 13/2003 Ps. 79 jo. UU 6/2023): 12 hari kerja setelah masa kerja
 * 12 bulan berturut-turut. Lembur (PP 35/2021): maks 4 jam/hari & 18 jam/minggu.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { getParam, upahDasar } from '../penggajian/param.js';
import { upahLembur } from '../penggajian/kalkulasi.js';
import { NAMA_PEGAWAI_SQL, assertBolehMengajukan, assertBolehMenyetujui, getPegawai, hitungHariCuti, masaKerjaBulan, rantaiAtasanPegawai, ymd } from './common.js';
import { kabariStaf } from '../notif-staf/notif-staf.service.js';
import { hasPermission } from '../../config/permissions.js';

export const cutiRouter = Router();
export const lemburRouter = Router();

// =============================================================================
// SALDO CUTI
// =============================================================================

/** Pastikan baris saldo ada (kuota default dari jenis cuti), kunci untuk update. */
export async function saldoCuti(conn, pegawaiId, tahun, jenis) {
  if (jenis.kuota_tahunan == null) return null;
  await query('INSERT IGNORE INTO sdm_saldo_cuti (pegawai_id, tahun, jenis_cuti_id, kuota) VALUES (?, ?, ?, ?)', [pegawaiId, tahun, jenis.id, jenis.kuota_tahunan], conn);
  return queryOne('SELECT * FROM sdm_saldo_cuti WHERE pegawai_id = ? AND tahun = ? AND jenis_cuti_id = ? FOR UPDATE', [pegawaiId, tahun, jenis.id], conn);
}

/** Saldo semua jenis cuti berkuota untuk pegawai pada tahun tertentu. */
export async function ringkasanSaldo(pegawaiId, tahun) {
  return query(
    `SELECT jc.id AS jenis_cuti_id, jc.nama, COALESCE(s.kuota, jc.kuota_tahunan) AS kuota, COALESCE(s.terpakai, 0) AS terpakai,
            (SELECT COALESCE(SUM(c.jumlah_hari), 0) FROM sdm_cuti c WHERE c.pegawai_id = ? AND c.jenis_cuti_id = jc.id
               AND c.status = 'DIAJUKAN' AND YEAR(c.tanggal_mulai) = ?) AS menunggu
       FROM sdm_jenis_cuti jc
       LEFT JOIN sdm_saldo_cuti s ON s.jenis_cuti_id = jc.id AND s.pegawai_id = ? AND s.tahun = ?
      WHERE jc.kuota_tahunan IS NOT NULL AND jc.aktif = 1`,
    [pegawaiId, tahun, pegawaiId, tahun],
  );
}

// =============================================================================
// CUTI
// =============================================================================
const SELECT_CUTI = `
  SELECT c.*, DATE_FORMAT(c.tanggal_mulai, '%Y-%m-%d') AS tanggal_mulai, DATE_FORMAT(c.tanggal_selesai, '%Y-%m-%d') AS tanggal_selesai,
         ${NAMA_PEGAWAI_SQL('p')} AS pegawai_nama, p.nip, p.unit_id, u.nama AS unit_nama, jc.nama AS jenis_nama,
         ${NAMA_PEGAWAI_SQL('pg')} AS pengganti_nama, ua.nama AS disetujui_nama
    FROM sdm_cuti c JOIN sdm_pegawai p ON p.id = c.pegawai_id JOIN sdm_jenis_cuti jc ON jc.id = c.jenis_cuti_id
    LEFT JOIN unit u ON u.id = p.unit_id LEFT JOIN sdm_pegawai pg ON pg.id = c.pengganti_id LEFT JOIN pengguna ua ON ua.id = c.disetujui_by`;

/** Daftar cuti (petugas SDM / atasan). `perlu_saya=true` → hanya yang bisa saya setujui. */
cutiRouter.get('/', async (req, res) => {
  const lihatSemua = hasPermission(req.user.izin, 'sdm.lihat') || hasPermission(req.user.izin, 'sdm.setujui');
  const paging = parsePaging(req.query, { defaultSort: 'c.id', defaultDir: 'DESC' });
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  if (!lihatSemua) {
    // Bukan petugas SDM: hanya pengajuan bawahan langsung (sebagai atasan).
    where.push('p.atasan_pegawai_id IN (SELECT id FROM sdm_pegawai WHERE pengguna_id = ?)');
    params.push(req.user.id);
  }
  for (const [k, col] of [['status', 'c.status'], ['pegawai_id', 'c.pegawai_id'], ['unit_id', 'p.unit_id']]) {
    if (req.query[k]) {
      where.push(`${col} = ?`);
      params.push(String(req.query[k]));
    }
  }
  if (req.query.bulan && /^\d{4}-\d{2}$/.test(String(req.query.bulan))) {
    where.push("DATE_FORMAT(c.tanggal_mulai, '%Y-%m') <= ? AND DATE_FORMAT(c.tanggal_selesai, '%Y-%m') >= ?");
    params.push(String(req.query.bulan), String(req.query.bulan));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`${SELECT_CUTI} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM sdm_cuti c JOIN sdm_pegawai p ON p.id = c.pegawai_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

cutiRouter.get('/saldo/:pegawaiId', async (req, res) => {
  const pid = paramId(req, 'pegawaiId');
  const p = await getPegawai(pid);
  if (p.pengguna_id !== req.user.id && !hasPermission(req.user.izin, 'sdm.lihat')) await assertBolehMengajukan(req.user, pid);
  const tahun = Number(req.query.tahun) || new Date().getFullYear();
  return ok(res, await ringkasanSaldo(pid, tahun));
});

const cutiSchema = z.object({
  pegawai_id: zx.id(),
  jenis_cuti_id: zx.id('Jenis cuti wajib dipilih'),
  tanggal_mulai: zx.date(),
  tanggal_selesai: zx.date(),
  alasan: zx.str(255, 'Alasan wajib diisi'),
  pengganti_id: zx.optId(),
});

cutiRouter.post('/', validate({ body: cutiSchema }), async (req, res) => {
  const d = req.body;
  await assertBolehMengajukan(req.user, d.pegawai_id);
  if (d.tanggal_selesai < d.tanggal_mulai) throw BadRequest('Tanggal selesai sebelum tanggal mulai');
  if (d.tanggal_mulai.slice(0, 4) !== d.tanggal_selesai.slice(0, 4)) throw BadRequest('Pengajuan cuti tidak boleh melewati pergantian tahun — pisahkan menjadi dua pengajuan');
  if (d.pengganti_id === d.pegawai_id) throw BadRequest('Pengganti tidak boleh diri sendiri');

  const id = await transaction(async (conn) => {
    const p = await getPegawai(d.pegawai_id, conn);
    const jenis = await queryOne('SELECT * FROM sdm_jenis_cuti WHERE id = ? AND aktif = 1', [d.jenis_cuti_id], conn);
    if (!jenis) throw NotFound('Jenis cuti');
    const overlap = await queryOne(
      "SELECT id FROM sdm_cuti WHERE pegawai_id = ? AND status IN ('DIAJUKAN','DISETUJUI') AND tanggal_mulai <= ? AND tanggal_selesai >= ?",
      [d.pegawai_id, d.tanggal_selesai, d.tanggal_mulai],
      conn,
    );
    if (overlap) throw Conflict('Sudah ada pengajuan cuti pada rentang tanggal tersebut');

    const hari = await hitungHariCuti(d.pegawai_id, d.tanggal_mulai, d.tanggal_selesai, jenis.hitung_kalender, conn);
    if (hari <= 0) throw BadRequest('Rentang tanggal tidak mengandung hari kerja');
    if (jenis.maks_hari && hari > jenis.maks_hari) throw BadRequest(`${jenis.nama} maksimal ${jenis.maks_hari} hari per pengajuan`);

    if (jenis.kuota_tahunan != null) {
      if (jenis.kode === 'TAHUNAN' && masaKerjaBulan(String(p.tanggal_masuk).slice(0, 10), d.tanggal_mulai) < 12) {
        throw BadRequest('Hak cuti tahunan berlaku setelah masa kerja 12 bulan berturut-turut');
      }
      const s = await saldoCuti(conn, d.pegawai_id, Number(d.tanggal_mulai.slice(0, 4)), jenis);
      const pending = await queryOne(
        "SELECT COALESCE(SUM(jumlah_hari),0) AS n FROM sdm_cuti WHERE pegawai_id = ? AND jenis_cuti_id = ? AND status = 'DIAJUKAN' AND YEAR(tanggal_mulai) = ?",
        [d.pegawai_id, jenis.id, Number(d.tanggal_mulai.slice(0, 4))],
        conn,
      );
      const sisa = Number(s.kuota) - Number(s.terpakai) - Number(pending.n);
      if (hari > sisa) throw BadRequest(`Sisa saldo ${jenis.nama} tidak cukup (sisa ${sisa} hari, diajukan ${hari} hari)`);
    }
    const r = await query(
      'INSERT INTO sdm_cuti (pegawai_id, jenis_cuti_id, tanggal_mulai, tanggal_selesai, jumlah_hari, alasan, pengganti_id, pemohon_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [d.pegawai_id, jenis.id, d.tanggal_mulai, d.tanggal_selesai, hari, d.alasan, d.pengganti_id ?? null, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'sdm_cuti', entitasId: id, data: d });
  const row = await queryOne(`${SELECT_CUTI} WHERE c.id = ?`, [id]);
  // Lonceng (modules/notif-staf): atasan langsung yang punya akun; tanpa atasan → pemegang sdm.setujui.
  const atasan = (await rantaiAtasanPegawai(d.pegawai_id).catch(() => []))[0];
  kabariStaf({
    jenis: 'CUTI_DIAJUKAN', judul: `Pengajuan ${row?.jenis_nama ?? 'cuti'} menunggu persetujuan`,
    pesan: `${row?.pegawai_nama ?? 'Pegawai'} · ${d.tanggal_mulai} s.d. ${d.tanggal_selesai} (${row?.jumlah_hari ?? '-'} hari)`,
    tautan: '/sdm/pengajuan', ...(atasan ? { penggunaIds: [atasan] } : { izin: ['sdm.setujui'] }),
    kecualiPenggunaId: req.user.id, entitas: 'sdm_cuti', entitasId: id, kunci: `cuti:${id}:diajukan`,
  });
  return created(res, row);
});

async function putuskanCuti(req, setuju) {
  const id = paramId(req);
  return transaction(async (conn) => {
    const c = await queryOne('SELECT * FROM sdm_cuti WHERE id = ? FOR UPDATE', [id], conn);
    if (!c) throw NotFound('Pengajuan cuti');
    if (c.status !== 'DIAJUKAN') throw Conflict(`Pengajuan sudah ${c.status.toLowerCase()}`);
    const p = await getPegawai(c.pegawai_id, conn);
    await assertBolehMenyetujui(req.user, p, c.pemohon_user_id, conn);
    if (setuju) {
      const jenis = await queryOne('SELECT * FROM sdm_jenis_cuti WHERE id = ?', [c.jenis_cuti_id], conn);
      const s = await saldoCuti(conn, c.pegawai_id, Number(String(c.tanggal_mulai).slice(0, 4)), jenis);
      if (s) {
        if (Number(s.terpakai) + Number(c.jumlah_hari) > Number(s.kuota)) throw Conflict('Saldo cuti tidak lagi mencukupi');
        await query('UPDATE sdm_saldo_cuti SET terpakai = terpakai + ? WHERE pegawai_id = ? AND tahun = ? AND jenis_cuti_id = ?', [c.jumlah_hari, s.pegawai_id, s.tahun, s.jenis_cuti_id], conn);
      }
    }
    await query('UPDATE sdm_cuti SET status = ?, disetujui_by = ?, disetujui_at = NOW(), catatan_persetujuan = ? WHERE id = ?', [setuju ? 'DISETUJUI' : 'DITOLAK', req.user.id, req.body?.catatan ?? null, id], conn);
    return id;
  });
}
/** Catatan keputusan: opsional saat setuju, WAJIB (alasan) saat menolak. */
export const setujuiSchema = z.object({ catatan: zx.optStr(255) });
export const tolakSchema = z.object({ catatan: zx.str(255, 'Alasan penolakan wajib diisi') });

cutiRouter.post('/:id/setujui', validate({ body: setujuiSchema }), async (req, res) => {
  const id = await putuskanCuti(req, true);
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_cuti', entitasId: id, data: { status: 'DISETUJUI' } });
  return ok(res, await queryOne(`${SELECT_CUTI} WHERE c.id = ?`, [id]));
});
cutiRouter.post('/:id/tolak', validate({ body: tolakSchema }), async (req, res) => {
  const id = await putuskanCuti(req, false);
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_cuti', entitasId: id, data: { status: 'DITOLAK', catatan: req.body?.catatan } });
  return ok(res, await queryOne(`${SELECT_CUTI} WHERE c.id = ?`, [id]));
});

/** Batalkan pengajuan sendiri; cuti yang sudah disetujui & belum dimulai → saldo dikembalikan. */
cutiRouter.post('/:id/batal', async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const c = await queryOne("SELECT *, DATE_FORMAT(tanggal_mulai, '%Y-%m-%d') AS mulai FROM sdm_cuti WHERE id = ? FOR UPDATE", [id], conn);
    if (!c) throw NotFound('Pengajuan cuti');
    await assertBolehMengajukan(req.user, c.pegawai_id);
    if (!['DIAJUKAN', 'DISETUJUI'].includes(c.status)) throw Conflict('Pengajuan tidak bisa dibatalkan');
    if (c.status === 'DISETUJUI') {
      if (c.mulai <= ymd(new Date())) throw Conflict('Cuti yang sudah berjalan tidak dapat dibatalkan');
      await query('UPDATE sdm_saldo_cuti SET terpakai = GREATEST(0, terpakai - ?) WHERE pegawai_id = ? AND tahun = ? AND jenis_cuti_id = ?', [c.jumlah_hari, c.pegawai_id, Number(c.mulai.slice(0, 4)), c.jenis_cuti_id], conn);
    }
    await query("UPDATE sdm_cuti SET status = 'BATAL' WHERE id = ?", [id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_cuti', entitasId: id, data: { status: 'BATAL' } });
  return ok(res, { id, status: 'BATAL' });
});

/** Ubah kuota saldo (mis. carry-over / penyesuaian) — petugas SDM. */
cutiRouter.put('/saldo/:pegawaiId', validate({ body: z.object({ tahun: zx.num(z.number().int().min(2000).max(2100)), jenis_cuti_id: zx.id(), kuota: zx.num(z.number().min(0).max(366)) }) }), async (req, res) => {
  if (!hasPermission(req.user.izin, 'sdm.kelola')) throw Forbidden('Hanya petugas SDM yang dapat mengubah saldo');
  const pid = paramId(req, 'pegawaiId');
  await getPegawai(pid);
  if (!(await queryOne('SELECT id FROM sdm_jenis_cuti WHERE id = ? AND kuota_tahunan IS NOT NULL', [req.body.jenis_cuti_id]))) throw BadRequest('Jenis cuti tidak berkuota tahunan');
  // Kuota tidak boleh lebih kecil dari yang sudah terpakai.
  const terpakai = await queryOne('SELECT terpakai FROM sdm_saldo_cuti WHERE pegawai_id = ? AND tahun = ? AND jenis_cuti_id = ?', [pid, req.body.tahun, req.body.jenis_cuti_id]);
  if (terpakai && Number(req.body.kuota) < Number(terpakai.terpakai)) throw BadRequest(`Kuota tidak boleh kurang dari cuti yang sudah terpakai (${Number(terpakai.terpakai)} hari)`);
  const b = req.body;
  await query(
    'INSERT INTO sdm_saldo_cuti (pegawai_id, tahun, jenis_cuti_id, kuota) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE kuota = VALUES(kuota)',
    [pid, b.tahun, b.jenis_cuti_id, b.kuota],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_saldo_cuti', entitasId: pid, data: b });
  return ok(res, await ringkasanSaldo(pid, b.tahun));
});

// =============================================================================
// LEMBUR
// =============================================================================
const SELECT_LEMBUR = `
  SELECT l.*, DATE_FORMAT(l.tanggal, '%Y-%m-%d') AS tanggal, ${NAMA_PEGAWAI_SQL('p')} AS pegawai_nama, p.nip, u.nama AS unit_nama, ua.nama AS disetujui_nama,
         gp.status AS periode_status, gp.tahun AS periode_tahun, gp.bulan AS periode_bulan
    FROM sdm_lembur l JOIN sdm_pegawai p ON p.id = l.pegawai_id LEFT JOIN unit u ON u.id = p.unit_id LEFT JOIN pengguna ua ON ua.id = l.disetujui_by
    LEFT JOIN gaji_periode gp ON gp.id = l.periode_id`;

lemburRouter.get('/', async (req, res) => {
  const lihatSemua = hasPermission(req.user.izin, 'sdm.lihat') || hasPermission(req.user.izin, 'sdm.setujui');
  const paging = parsePaging(req.query, { defaultSort: 'l.id', defaultDir: 'DESC' });
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  if (!lihatSemua) {
    where.push('p.atasan_pegawai_id IN (SELECT id FROM sdm_pegawai WHERE pengguna_id = ?)');
    params.push(req.user.id);
  }
  for (const [k, col] of [['status', 'l.status'], ['pegawai_id', 'l.pegawai_id'], ['unit_id', 'p.unit_id']]) {
    if (req.query[k]) {
      where.push(`${col} = ?`);
      params.push(String(req.query[k]));
    }
  }
  if (req.query.bulan && /^\d{4}-\d{2}$/.test(String(req.query.bulan))) {
    where.push("DATE_FORMAT(l.tanggal, '%Y-%m') = ?");
    params.push(String(req.query.bulan));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`${SELECT_LEMBUR} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM sdm_lembur l JOIN sdm_pegawai p ON p.id = l.pegawai_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

const lemburSchema = z.object({
  pegawai_id: zx.id(),
  tanggal: zx.date(),
  jam_mulai: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam HH:mm (00:00–23:59)'),
  jam_selesai: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam HH:mm (00:00–23:59)'),
  alasan: zx.str(255, 'Alasan/uraian pekerjaan wajib diisi'),
});

/** Hari libur bagi pegawai? (libur nasional, jadwal OFF, atau akhir pekan bila tanpa jadwal). */
async function jenisHariLembur(conn, pegawaiId, tanggal, hariKerjaSeminggu) {
  if (await queryOne('SELECT 1 FROM sdm_hari_libur WHERE tanggal = ?', [tanggal], conn)) return 'LIBUR';
  const j = await queryOne('SELECT MAX(s.is_libur = 0) AS kerja, COUNT(*) AS n FROM sdm_jadwal j JOIN sdm_shift s ON s.id = j.shift_id WHERE j.pegawai_id = ? AND j.tanggal = ?', [pegawaiId, tanggal], conn);
  if (Number(j.n) > 0) return Number(j.kerja) === 1 ? 'KERJA' : 'LIBUR';
  const dow = new Date(`${tanggal}T00:00`).getDay();
  return dow === 0 || (hariKerjaSeminggu === 5 && dow === 6) ? 'LIBUR' : 'KERJA';
}

lemburRouter.post('/', validate({ body: lemburSchema }), async (req, res) => {
  const d = req.body;
  await assertBolehMengajukan(req.user, d.pegawai_id);
  const mulai = new Date(`${d.tanggal}T${d.jam_mulai}:00`);
  const selesai = new Date(`${d.tanggal}T${d.jam_selesai}:00`);
  if (selesai <= mulai) selesai.setDate(selesai.getDate() + 1); // lewat tengah malam
  const menit = Math.round((selesai - mulai) / 60000);
  if (d.jam_mulai === d.jam_selesai) throw BadRequest('Jam mulai dan jam selesai lembur tidak boleh sama');
  if (menit > 12 * 60) throw BadRequest('Durasi lembur maksimal 12 jam dalam satu pengajuan');
  const param = await getParam();
  const id = await transaction(async (conn) => {
    await getPegawai(d.pegawai_id, conn);
    const jenisHari = await jenisHariLembur(conn, d.pegawai_id, d.tanggal, Number(param.HARI_KERJA_SEMINGGU));
    // Batas PP 35/2021: maks 4 jam sehari (hari kerja) & 18 jam seminggu.
    if (jenisHari === 'KERJA' && menit > 240) throw BadRequest('Lembur pada hari kerja maksimal 4 jam per hari (PP 35/2021)');
    const minggu = await queryOne(
      `SELECT COALESCE(SUM(durasi_menit),0) AS n FROM sdm_lembur WHERE pegawai_id = ? AND status IN ('DIAJUKAN','DISETUJUI')
         AND YEARWEEK(tanggal, 3) = YEARWEEK(?, 3)`,
      [d.pegawai_id, d.tanggal],
      conn,
    );
    if (Number(minggu.n) + menit > 18 * 60) throw BadRequest('Total lembur melebihi 18 jam dalam seminggu (PP 35/2021)');
    const dup = await queryOne("SELECT id FROM sdm_lembur WHERE pegawai_id = ? AND status IN ('DIAJUKAN','DISETUJUI') AND jam_mulai < ? AND jam_selesai > ?", [d.pegawai_id, selesai, mulai], conn);
    if (dup) throw Conflict('Waktu lembur bertabrakan dengan pengajuan lain');
    const r = await query(
      'INSERT INTO sdm_lembur (pegawai_id, tanggal, jam_mulai, jam_selesai, durasi_menit, jenis_hari, alasan, pemohon_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [d.pegawai_id, d.tanggal, mulai, selesai, menit, jenisHari, d.alasan, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'sdm_lembur', entitasId: id, data: d });
  return created(res, await queryOne(`${SELECT_LEMBUR} WHERE l.id = ?`, [id]));
});

async function putuskanLembur(req, setuju) {
  const id = paramId(req);
  return transaction(async (conn) => {
    const l = await queryOne('SELECT * FROM sdm_lembur WHERE id = ? FOR UPDATE', [id], conn);
    if (!l) throw NotFound('Pengajuan lembur');
    if (l.status !== 'DIAJUKAN') throw Conflict(`Pengajuan sudah ${l.status.toLowerCase()}`);
    const p = await getPegawai(l.pegawai_id, conn);
    await assertBolehMenyetujui(req.user, p, l.pemohon_user_id, conn);
    let upah = null;
    if (setuju) {
      const param = await getParam(conn);
      upah = upahLembur({
        upahSebulan: await upahDasar(l.pegawai_id, conn),
        menit: l.durasi_menit,
        jenisHari: l.jenis_hari,
        hariKerjaSeminggu: param.HARI_KERJA_SEMINGGU,
        pembagi: param.LEMBUR_PEMBAGI,
      }).upah;
    }
    await query('UPDATE sdm_lembur SET status = ?, upah = ?, disetujui_by = ?, disetujui_at = NOW() WHERE id = ?', [setuju ? 'DISETUJUI' : 'DITOLAK', upah, req.user.id, id], conn);
    return id;
  });
}
lemburRouter.post('/:id/setujui', validate({ body: setujuiSchema }), async (req, res) => {
  const id = await putuskanLembur(req, true);
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_lembur', entitasId: id, data: { status: 'DISETUJUI' } });
  return ok(res, await queryOne(`${SELECT_LEMBUR} WHERE l.id = ?`, [id]));
});
lemburRouter.post('/:id/tolak', validate({ body: tolakSchema }), async (req, res) => {
  const id = await putuskanLembur(req, false);
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_lembur', entitasId: id, data: { status: 'DITOLAK', catatan: req.body.catatan } });
  return ok(res, await queryOne(`${SELECT_LEMBUR} WHERE l.id = ?`, [id]));
});
lemburRouter.post('/:id/batal', async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const l = await queryOne('SELECT * FROM sdm_lembur WHERE id = ? FOR UPDATE', [id], conn);
    if (!l) throw NotFound('Pengajuan lembur');
    await assertBolehMengajukan(req.user, l.pegawai_id);
    if (!['DIAJUKAN', 'DISETUJUI'].includes(l.status)) throw Conflict('Pengajuan tidak bisa dibatalkan');
    if (l.periode_id) {
      // Lembur sudah masuk perhitungan gaji: boleh dibatalkan hanya selama periode itu belum
      // disetujui; periode yang sudah dihitung kembali ke DRAFT agar wajib dihitung ulang.
      const g = await queryOne('SELECT id, status FROM gaji_periode WHERE id = ? FOR UPDATE', [l.periode_id], conn);
      if (g && ['DISETUJUI', 'DIKUNCI'].includes(g.status)) throw Conflict('Lembur sudah masuk periode gaji yang disetujui/dibayar — tidak dapat dibatalkan');
      if (g?.status === 'DIHITUNG') await query("UPDATE gaji_periode SET status = 'DRAFT' WHERE id = ?", [g.id], conn);
    }
    await query("UPDATE sdm_lembur SET status = 'BATAL', periode_id = NULL WHERE id = ?", [id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_lembur', entitasId: id, data: { status: 'BATAL' } });
  return ok(res, { id, status: 'BATAL' });
});
