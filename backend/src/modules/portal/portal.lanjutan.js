/**
 * PORTAL PASIEN LANJUTAN (N3-07) — layanan resep ulang obat kronis, pengingat minum obat, materi edukasi,
 * akses keluarga/wali, dan pengaduan online bertiket.
 *
 * ATURAN ISOLASI: semua data dibaca/ditulis dengan `req.portal.pasienId` dari sesi (pasien sendiri, atau
 * pasien lain lewat akses keluarga AKTIF yang divalidasi tiap permintaan + hak per fitur). Pengelolaan akses
 * keluarga & konteks hanya untuk pemilik akun (`req.portal.pemilikId`).
 *
 * Pasien (sesi portal), dipasang di module.js:
 *   GET  /resep-ulang/obat                obat kronis yang bisa diminta ulang (resep diserahkan ≤ 120 hari)
 *   GET  /resep-ulang  · POST /resep-ulang { resep_id, item_ids[], catatan? } · POST /resep-ulang/:id/batal
 *   GET  /pengingat · GET /pengingat/obat-aktif · POST /pengingat · PATCH /pengingat/:id · DELETE /pengingat/:id
 *   GET  /edukasi?kategori= · GET /edukasi/:id
 *   GET  /komplain · GET /komplain/unit · POST /komplain { kategori, unit_id?, deskripsi }
 *   GET  /keluarga · POST /keluarga/undang · POST /keluarga/:id/terima|tolak|cabut · PATCH /keluarga/:id
 *   POST /konteks { akses_id | null }     pakai akses keluarga / kembali ke akun sendiri
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { buatKomplain, jumlahKomplain24Jam, komplainPasien, KATEGORI_KOMPLAIN } from '../kepuasan/komplain.service.js';
import { SQL_JENIS_RAWAT } from '../rawat-inap/jenis-unit.js';
import * as kel from './portal.keluarga.js';

/** Batas sederhana per kunci di memori (permintaan tulis portal). */
const ember = new Map();
function batasi(kunci, limit, windowMs) {
  const now = Date.now();
  const arr = (ember.get(kunci) ?? []).filter((t) => now - t < windowMs);
  arr.push(now);
  ember.set(kunci, arr);
  if (ember.size > 5000) for (const [k, v] of ember) if (!v.some((t) => now - t < windowMs)) ember.delete(k);
  if (arr.length > limit) throw new AppError(429, 'TOO_MANY_REQUESTS', 'Terlalu banyak permintaan. Coba lagi nanti.');
}

/**
 * @param {{ auditPortal: (req:any, aksi:string, data:any) => Promise<void> }} deps
 */
export function portalLanjutanRouter({ auditPortal }) {
  const r = Router();
  const hak = kel.perluHak;

  // =============================================================================
  // RESEP ULANG OBAT KRONIS
  // =============================================================================
  const HARI_RESEP = 120;
  r.get('/resep-ulang/obat', hak('RESEP_ULANG'), async (req, res) => {
    const rows = await query(
      `SELECT ri.id AS item_id, ri.resep_id, ri.barang_id, ri.qty, ri.qty_diberikan, ri.signa, b.nama AS barang_nama, b.kekuatan, b.satuan,
              r.no_resep, r.waktu_serah, ${NAMA_NAKES_SQL('n')} AS dokter_nama, u.nama AS unit_nama
         FROM resep_item ri JOIN resep r ON r.id = ri.resep_id JOIN barang b ON b.id = ri.barang_id
         LEFT JOIN nakes n ON n.id = r.dokter_id LEFT JOIN kunjungan k ON k.id = r.kunjungan_id LEFT JOIN unit u ON u.id = k.unit_id
        WHERE r.pasien_id = ? AND r.status = 'DISERAHKAN' AND r.waktu_serah >= NOW() - INTERVAL ? DAY
          AND ri.racikan_grup IS NULL AND (ri.kronis = 1 OR b.is_kronis = 1) AND b.aktif = 1 AND b.deleted_at IS NULL
          AND COALESCE(ri.qty_diberikan, ri.qty) > 0
        ORDER BY r.waktu_serah DESC, ri.id`,
      [req.portal.pasienId, HARI_RESEP],
    );
    // Kelompokkan per resep (satu permintaan = satu resep asal).
    const map = new Map();
    for (const x of rows) {
      if (!map.has(x.resep_id)) map.set(x.resep_id, { resep_id: x.resep_id, no_resep: x.no_resep, waktu_serah: x.waktu_serah, dokter_nama: x.dokter_nama, unit_nama: x.unit_nama, items: [] });
      map.get(x.resep_id).items.push({ item_id: x.item_id, barang_nama: x.barang_nama, kekuatan: x.kekuatan, satuan: x.satuan, qty: Number(x.qty_diberikan ?? x.qty), signa: x.signa });
    }
    return ok(res, [...map.values()]);
  });

  r.get('/resep-ulang', hak('RESEP_ULANG'), async (req, res) => {
    const rows = await query(
      `SELECT pr.id, pr.no_permintaan, pr.status, pr.catatan_pasien, pr.catatan_keputusan, pr.diputuskan_at, pr.diputuskan_peran, pr.tanggal_ambil,
              pr.created_at, ra.no_resep AS resep_asal_no, rb.no_resep AS resep_baru_no, ${NAMA_NAKES_SQL('n')} AS dokter_nama
         FROM portal_resep_ulang pr JOIN resep ra ON ra.id = pr.resep_asal_id LEFT JOIN resep rb ON rb.id = pr.resep_id LEFT JOIN nakes n ON n.id = pr.dokter_id
        WHERE pr.pasien_id = ? ORDER BY pr.id DESC LIMIT 50`,
      [req.portal.pasienId],
    );
    const items = rows.length
      ? await query(
          `SELECT i.permintaan_id, i.qty, i.signa, b.nama AS barang_nama, b.kekuatan, b.satuan FROM portal_resep_ulang_item i JOIN barang b ON b.id = i.barang_id
            WHERE i.permintaan_id IN (?) ORDER BY i.id`,
          [rows.map((x) => x.id)],
        )
      : [];
    return ok(res, rows.map((x) => ({ ...x, items: items.filter((i) => i.permintaan_id === x.id) })));
  });

  const resepUlangSchema = z.object({
    resep_id: zx.id('Pilih resep asal'),
    item_ids: z.array(zx.id()).min(1, 'Pilih minimal satu obat').max(20),
    catatan: zx.optStr(500),
  });
  r.post('/resep-ulang', hak('RESEP_ULANG'), validate({ body: resepUlangSchema }), async (req, res) => {
    batasi(`ru:${req.portal.pemilikId}`, 5, 60 * 60_000);
    const { resep_id: resepId, item_ids: ids, catatan } = req.body;
    const out = await transaction(async (conn) => {
      // Kunci baris pasien agar dua permintaan bersamaan tidak lolos aturan "satu permintaan aktif".
      await queryOne('SELECT id FROM pasien WHERE id = ? FOR UPDATE', [req.portal.pasienId], conn);
      const aktif = await queryOne("SELECT no_permintaan FROM portal_resep_ulang WHERE pasien_id = ? AND status IN ('DIAJUKAN','DISETUJUI')", [req.portal.pasienId], conn);
      if (aktif) throw Conflict(`Masih ada permintaan resep ulang yang diproses (${aktif.no_permintaan})`);
      const resep = await queryOne(
        "SELECT id, dokter_id, depo_id FROM resep WHERE id = ? AND pasien_id = ? AND status = 'DISERAHKAN' AND waktu_serah >= NOW() - INTERVAL ? DAY",
        [resepId, req.portal.pasienId, HARI_RESEP],
        conn,
      );
      if (!resep) throw NotFound('Resep asal');
      const uniq = [...new Set(ids)];
      const items = await query(
        `SELECT ri.id, ri.barang_id, ri.qty, ri.qty_diberikan, ri.signa FROM resep_item ri JOIN barang b ON b.id = ri.barang_id
          WHERE ri.resep_id = ? AND ri.id IN (?) AND ri.racikan_grup IS NULL AND (ri.kronis = 1 OR b.is_kronis = 1) AND b.aktif = 1 AND b.deleted_at IS NULL`,
        [resep.id, uniq],
        conn,
      );
      if (items.length !== uniq.length) throw BadRequest('Hanya obat kronis dari resep tersebut yang dapat diminta ulang');
      const no = await nextDailyNo(conn, 'PRU');
      const ins = await query(
        'INSERT INTO portal_resep_ulang (no_permintaan, pasien_id, diajukan_oleh_id, resep_asal_id, dokter_id, depo_id, catatan_pasien) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [no, req.portal.pasienId, req.portal.pemilikId, resep.id, resep.dokter_id ?? null, resep.depo_id ?? null, catatan ?? null],
        conn,
      );
      for (const it of items) {
        await query('INSERT INTO portal_resep_ulang_item (permintaan_id, resep_item_id, barang_id, qty, signa) VALUES (?, ?, ?, ?, ?)', [ins.insertId, it.id, it.barang_id, Number(it.qty_diberikan ?? it.qty), it.signa], conn);
      }
      return { id: ins.insertId, no_permintaan: no };
    });
    await auditPortal(req, 'RESEP_ULANG', { id: out.id, no: out.no_permintaan });
    return created(res, out);
  });

  r.post('/resep-ulang/:id/batal', hak('RESEP_ULANG'), async (req, res) => {
    const x = await query("UPDATE portal_resep_ulang SET status = 'DIBATALKAN' WHERE id = ? AND pasien_id = ? AND status = 'DIAJUKAN'", [paramId(req), req.portal.pasienId]);
    if (!x.affectedRows) throw Conflict('Permintaan tidak dapat dibatalkan (sudah diputuskan atau bukan milik Anda)');
    await auditPortal(req, 'RU_BATAL', { id: paramId(req) });
    return ok(res, { id: paramId(req) });
  });

  // =============================================================================
  // PENGINGAT MINUM OBAT
  // =============================================================================
  const JAM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam HH:MM');
  const pengingatSchema = z.object({
    nama_obat: zx.str(150, 'Nama obat wajib diisi'),
    barang_id: zx.optId(),
    dosis: zx.optStr(100),
    jam: z.array(JAM).min(1, 'Isi minimal satu jam').max(6, 'Maksimal 6 jam per hari'),
    mulai: zx.date('Tanggal mulai wajib diisi'),
    sampai: zx.optDate(),
    aktif: zx.bool().default(true),
  });
  const rapikanJam = (jam) => [...new Set(jam)].sort();
  function cekTanggal(mulai, sampai, { baru }) {
    const hariIni = formatDate();
    if (baru && mulai < hariIni) throw BadRequest('Tanggal mulai tidak boleh sebelum hari ini');
    if (sampai && sampai < mulai) throw BadRequest('Tanggal selesai tidak boleh sebelum tanggal mulai');
    if (sampai && sampai > formatDate(new Date(new Date(`${mulai}T00:00:00`).getTime() + 366 * 86_400_000))) throw BadRequest('Pengingat maksimal 1 tahun');
  }

  r.get('/pengingat', hak('PENGINGAT'), async (req, res) => {
    const [rows, izin] = await Promise.all([
      query(
        `SELECT g.id, g.nama_obat, g.barang_id, g.dosis, g.jam, g.mulai, g.sampai, g.aktif, g.created_at, o.nama AS dibuat_oleh_nama, g.dibuat_oleh_id
           FROM portal_pengingat_obat g JOIN pasien o ON o.id = g.dibuat_oleh_id WHERE g.pasien_id = ? ORDER BY g.aktif DESC, g.id DESC LIMIT 50`,
        [req.portal.pasienId],
      ),
      queryOne('SELECT izin_wa, izin_email FROM pasien_notifikasi WHERE pasien_id = ?', [req.portal.pemilikId]),
    ]);
    return ok(res, {
      pengingat: rows.map((g) => ({ ...g, oleh_saya: Number(g.dibuat_oleh_id) === Number(req.portal.pemilikId), dibuat_oleh_id: undefined })),
      // Pesan pengingat dikirim ke pemilik akun yang mengaturnya → yang relevan adalah izin pemilik akun.
      izin: { wa: Boolean(izin?.izin_wa), email: Boolean(izin?.izin_email) },
    });
  });

  r.get('/pengingat/obat-aktif', hak('PENGINGAT'), async (req, res) => {
    const rows = await query(
      `SELECT DISTINCT ri.barang_id, b.nama, b.kekuatan, ri.signa
         FROM resep_item ri JOIN resep r ON r.id = ri.resep_id JOIN barang b ON b.id = ri.barang_id
        WHERE r.pasien_id = ? AND r.status = 'DISERAHKAN' AND r.waktu_serah >= NOW() - INTERVAL 60 DAY AND COALESCE(ri.qty_diberikan, ri.qty) > 0
        ORDER BY b.nama LIMIT 30`,
      [req.portal.pasienId],
    );
    return ok(res, rows.map((x) => ({ barang_id: x.barang_id, nama_obat: `${x.nama}${x.kekuatan ? ` ${x.kekuatan}` : ''}`, signa: x.signa })));
  });

  r.post('/pengingat', hak('PENGINGAT'), validate({ body: pengingatSchema }), async (req, res) => {
    const b = req.body;
    cekTanggal(b.mulai, b.sampai, { baru: true });
    const n = await queryOne('SELECT COUNT(*) AS n FROM portal_pengingat_obat WHERE pasien_id = ? AND aktif = 1', [req.portal.pasienId]);
    if (Number(n.n) >= 10) throw Conflict('Maksimal 10 pengingat aktif');
    if (b.barang_id && !(await queryOne('SELECT id FROM barang WHERE id = ? AND deleted_at IS NULL', [b.barang_id]))) throw BadRequest('Obat tidak ditemukan');
    const x = await query(
      'INSERT INTO portal_pengingat_obat (pasien_id, dibuat_oleh_id, nama_obat, barang_id, dosis, jam, mulai, sampai, aktif) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [req.portal.pasienId, req.portal.pemilikId, b.nama_obat, b.barang_id ?? null, b.dosis ?? null, JSON.stringify(rapikanJam(b.jam)), b.mulai, b.sampai ?? null, b.aktif ? 1 : 0],
    );
    await auditPortal(req, 'PENGINGAT', { id: x.insertId, aksi: 'tambah' });
    return created(res, { id: x.insertId });
  });

  r.patch('/pengingat/:id', hak('PENGINGAT'), validate({ body: partialUpdate(pengingatSchema) }), async (req, res) => {
    const id = paramId(req);
    const cur = await queryOne('SELECT * FROM portal_pengingat_obat WHERE id = ? AND pasien_id = ?', [id, req.portal.pasienId]);
    if (!cur) throw NotFound('Pengingat');
    const b = req.body;
    const mulai = b.mulai ?? String(cur.mulai).slice(0, 10);
    const sampai = b.sampai !== undefined ? b.sampai : cur.sampai ? String(cur.sampai).slice(0, 10) : null;
    cekTanggal(mulai, sampai, { baru: b.mulai !== undefined && b.mulai !== String(cur.mulai).slice(0, 10) });
    const sets = [];
    const params = [];
    for (const k of ['nama_obat', 'barang_id', 'dosis', 'mulai', 'sampai']) {
      if (b[k] !== undefined) {
        sets.push(`${k} = ?`);
        params.push(b[k]);
      }
    }
    if (b.jam) {
      sets.push('jam = ?');
      params.push(JSON.stringify(rapikanJam(b.jam)));
    }
    if (b.aktif !== undefined) {
      if (b.aktif && !cur.aktif) {
        const n = await queryOne('SELECT COUNT(*) AS n FROM portal_pengingat_obat WHERE pasien_id = ? AND aktif = 1', [req.portal.pasienId]);
        if (Number(n.n) >= 10) throw Conflict('Maksimal 10 pengingat aktif');
      }
      sets.push('aktif = ?');
      params.push(b.aktif ? 1 : 0);
    }
    if (!sets.length) throw BadRequest('Tidak ada perubahan');
    await query(`UPDATE portal_pengingat_obat SET ${sets.join(', ')} WHERE id = ? AND pasien_id = ?`, [...params, id, req.portal.pasienId]);
    await auditPortal(req, 'PENGINGAT', { id, aksi: 'ubah' });
    return ok(res, { id });
  });

  r.delete('/pengingat/:id', hak('PENGINGAT'), async (req, res) => {
    const x = await query('DELETE FROM portal_pengingat_obat WHERE id = ? AND pasien_id = ?', [paramId(req), req.portal.pasienId]);
    if (!x.affectedRows) throw NotFound('Pengingat');
    await auditPortal(req, 'PENGINGAT', { id: paramId(req), aksi: 'hapus' });
    return ok(res, { id: paramId(req) });
  });

  // =============================================================================
  // EDUKASI (materi umum, bukan data pasien)
  // =============================================================================
  r.get('/edukasi', async (req, res) => {
    const kategori = typeof req.query.kategori === 'string' ? req.query.kategori.trim().slice(0, 60) : '';
    const rows = await query(
      `SELECT id, judul, kategori, ringkasan, url_video, updated_at FROM portal_edukasi WHERE terbit = 1 AND deleted_at IS NULL ${kategori ? 'AND kategori = ?' : ''}
        ORDER BY urutan, id DESC LIMIT 200`,
      kategori ? [kategori] : [],
    );
    const kat = await query('SELECT kategori, COUNT(*) AS n FROM portal_edukasi WHERE terbit = 1 AND deleted_at IS NULL GROUP BY kategori ORDER BY kategori');
    return ok(res, { materi: rows, kategori: kat.map((k) => ({ kategori: k.kategori, n: Number(k.n) })) });
  });
  r.get('/edukasi/:id', async (req, res) => {
    const e = await queryOne('SELECT id, judul, kategori, ringkasan, isi, url_video, sumber, updated_at FROM portal_edukasi WHERE id = ? AND terbit = 1 AND deleted_at IS NULL', [paramId(req)]);
    if (!e) throw NotFound('Materi edukasi');
    return ok(res, e);
  });

  // =============================================================================
  // PENGADUAN ONLINE BERTIKET
  // =============================================================================
  r.get('/komplain', hak('KOMPLAIN'), async (req, res) => ok(res, await komplainPasien(req.portal.pasienId)));
  r.get('/komplain/unit', hak('KOMPLAIN'), async (_req, res) =>
    ok(res, await query(`SELECT id, nama, jenis FROM unit WHERE aktif = 1 AND deleted_at IS NULL AND jenis IN ('POLI','IGD',${SQL_JENIS_RAWAT},'LAB','RADIOLOGI','FARMASI','KASIR','ADMISI') ORDER BY jenis, nama`)),
  );
  const komplainSchema = z.object({
    kategori: z.enum(KATEGORI_KOMPLAIN, { error: 'Pilih kategori' }),
    unit_id: zx.optId(),
    deskripsi: z.string().trim().min(20, 'Ceritakan pengaduan minimal 20 karakter').max(3000, 'Maksimal 3000 karakter'),
  });
  r.post('/komplain', hak('KOMPLAIN'), validate({ body: komplainSchema }), async (req, res) => {
    batasi(`kmp:${req.portal.pemilikId}`, 5, 60 * 60_000);
    if ((await jumlahKomplain24Jam({ pelaporPasienId: req.portal.pemilikId })) >= 3) throw new AppError(429, 'TOO_MANY_REQUESTS', 'Maksimal 3 pengaduan per 24 jam. Pengaduan Anda sebelumnya sedang ditindaklanjuti.');
    if (req.body.unit_id && !(await queryOne('SELECT id FROM unit WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [req.body.unit_id]))) throw BadRequest('Unit tidak valid');
    const pelapor = await queryOne('SELECT nama, no_hp, email FROM pasien WHERE id = ?', [req.portal.pemilikId]);
    const k = await buatKomplain({
      kanal: 'PORTAL',
      kategori: req.body.kategori,
      grading: 'HIJAU', // grading awal; petugas pengaduan menilai ulang (merah/kuning/hijau)
      pelapor_nama: `${pelapor?.nama ?? 'Pasien'}${req.portal.akses ? ' (keluarga, via portal)' : ' (portal pasien)'}`,
      pelapor_kontak: pelapor?.no_hp ?? pelapor?.email ?? null,
      unit_id: req.body.unit_id ?? null,
      pasien_id: req.portal.pasienId,
      pelapor_pasien_id: req.portal.pemilikId,
      deskripsi: req.body.deskripsi,
    });
    await auditPortal(req, 'KOMPLAIN', { id: k.id, no: k.no_komplain });
    return created(res, k);
  });

  // =============================================================================
  // AKSES KELUARGA (hanya pemilik akun, bukan saat memakai akses keluarga)
  // =============================================================================
  r.get('/keluarga', kel.hanyaPemilik, async (req, res) => ok(res, { ...(await kel.daftarAkses(req.portal.pemilikId)), hak_tersedia: kel.HAK_KELUARGA }));

  const hakSchema = z.array(z.enum(Object.keys(kel.HAK_KELUARGA))).min(1, 'Pilih minimal satu hak').max(Object.keys(kel.HAK_KELUARGA).length);
  const undangSchema = z.object({
    no_rm_keluarga: z.preprocess(
      (v) => (typeof v === 'string' ? v.replace(/[\s.\-]/g, '') : v),
      z.string().regex(/^(\d{1,10}|\d{16})$/, 'Isi No. RM keluarga (angka) atau NIK keluarga (16 digit)'),
    ),
    tanggal_lahir_keluarga: zx.date('Tanggal lahir keluarga wajib diisi'),
    hubungan: z.enum(kel.HUBUNGAN, { error: 'Pilih hubungan' }),
    hak: hakSchema,
    berlaku_sampai: zx.optDate(),
    setuju: z.literal(true, { error: 'Centang persetujuan pemberian akses data kesehatan Anda' }),
  });
  r.post('/keluarga/undang', kel.hanyaPemilik, validate({ body: undangSchema }), async (req, res) => {
    batasi(`kel:${req.portal.pemilikId}`, 5, 15 * 60_000);
    const x = await kel.undang(req.portal.pemilikId, req.body);
    await auditPortal(req, 'KELUARGA', { aksi: 'undang', id: x.id, wali_pasien_id: x.wali_pasien_id, hak: req.body.hak, hubungan: req.body.hubungan });
    return created(res, { id: x.id });
  });
  r.patch('/keluarga/:id', kel.hanyaPemilik, validate({ body: z.object({ hak: hakSchema.optional(), berlaku_sampai: zx.optDate() }) }), async (req, res) => {
    await kel.ubahAkses(req.portal.pemilikId, paramId(req), req.body);
    await auditPortal(req, 'KELUARGA', { aksi: 'ubah', id: paramId(req), ...req.body });
    return ok(res, { id: paramId(req) });
  });
  r.post('/keluarga/:id/terima', kel.hanyaPemilik, async (req, res) => {
    await kel.jawabUndangan(req.portal.pemilikId, paramId(req), true);
    await auditPortal(req, 'KELUARGA', { aksi: 'terima', id: paramId(req) });
    return ok(res, { id: paramId(req) });
  });
  r.post('/keluarga/:id/tolak', kel.hanyaPemilik, async (req, res) => {
    await kel.jawabUndangan(req.portal.pemilikId, paramId(req), false);
    await auditPortal(req, 'KELUARGA', { aksi: 'tolak', id: paramId(req) });
    return ok(res, { id: paramId(req) });
  });
  r.post('/keluarga/:id/cabut', kel.hanyaPemilik, validate({ body: z.object({ alasan: zx.optStr(255) }) }), async (req, res) => {
    const id = paramId(req);
    const a = await queryOne('SELECT pasien_id, wali_pasien_id FROM portal_akses_keluarga WHERE id = ?', [id]);
    const me = Number(req.portal.pemilikId);
    if (!a || (Number(a.pasien_id) !== me && Number(a.wali_pasien_id) !== me)) throw NotFound('Akses keluarga');
    await kel.cabut(id, { oleh: Number(a.pasien_id) === me ? 'PASIEN' : 'WALI', pemilikId: me, alasan: req.body.alasan ?? null });
    await auditPortal(req, 'KELUARGA', { aksi: 'cabut', id });
    return ok(res, { id });
  });

  r.post('/konteks', validate({ body: z.object({ akses_id: zx.optId() }) }), async (req, res) => {
    await kel.setKonteks(req.portal.sesiId, req.portal.pemilikId, req.body.akses_id ?? null);
    await auditPortal(req, 'KONTEKS', { akses_id: req.body.akses_id ?? null, pemilik_pasien_id: req.portal.pemilikId });
    return ok(res, { akses_id: req.body.akses_id ?? null });
  });

  return r;
}
