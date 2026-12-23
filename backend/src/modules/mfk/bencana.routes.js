/**
 * KESIAPSIAGAAN BENCANA RUMAH SAKIT  (/api/v1/mfk/bencana)
 * Dasar: Permenkes 1/2026 tentang KLB, Wabah & Krisis Kesehatan — Ps. 103 (kesiapsiagaan, simulasi
 * ≥ 1× setahun), Ps. 104 ayat (2), (8) huruf b & (11) (program Fasyankes Aman Bencana: sistem
 * pengelolaan kedaruratan, komando, perencanaan kedaruratan RS), Ps. 105 huruf b–c (menyusun rencana
 * penanggulangan bencana di fasyankes & simulasi berkala untuk mengevaluasinya).
 *
 *   GET  /bencana/rencana · GET /bencana/rencana/:id · POST /bencana/rencana · PATCH /bencana/rencana/:id (DRAFT)
 *   POST /bencana/rencana/:id/sahkan { tanggal_pengesahan, disahkan_oleh, berlaku_sampai } · POST /bencana/rencana/:id/cabut
 *   GET  /bencana/simulasi · POST /bencana/simulasi · PATCH /bencana/simulasi/:id
 *   POST /bencana/simulasi/:id/laporan { … }  → TERLAKSANA  ·  POST /bencana/simulasi/:id/batal { alasan }
 *   GET  /bencana/kejadian?status= · GET /bencana/kejadian/:id (+ korban & rekap triase)
 *   POST /bencana/kejadian (aktivasi) · POST /bencana/kejadian/:id/selesai { ringkasan_akhir }
 *   POST /bencana/kejadian/:id/korban { cara_masuk, korban:[{ triase, jenis_kelamin, perkiraan_umur, ciri_ciri, no_tag? }] }
 *        REGISTRASI CEPAT KORBAN MASSAL: tiap korban → pasien tanpa identitas (nama sementara
 *        "KORBAN <kode> <no>") + kunjungan IGD lewat alur pendaftaran IGD yang sama (kunjungan.service).
 *   PATCH /bencana/korban/:id { triase, disposisi, ciri_ciri, catatan } · DELETE /bencana/korban/:id (registrasi macet)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextNumber } from '../../core/numbering.js';
import { maskPribadi } from '../../core/mask.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { daftarSchema } from '../kunjungan/kunjungan.schema.js';
import * as kunjunganService from '../kunjungan/kunjungan.service.js';
import { skorHva, tanggalLahirPerkiraan } from './mfk.rules.js';

registerLampiranEntitas('bencana_rencana', { lihat: ['bencana.lihat', 'bencana.kelola'], tulis: ['bencana.kelola'], tipe: ['pdf', 'image'] });
registerLampiranEntitas('bencana_simulasi', { lihat: ['bencana.lihat', 'bencana.kelola'], tulis: ['bencana.kelola'], tipe: ['pdf', 'image'] });

export const bencanaRouter = Router();
const LIHAT = requirePermission('bencana.lihat', 'bencana.kelola');
const KELOLA = requirePermission('bencana.kelola');
const KORBAN = requirePermission('bencana.korban', 'bencana.kelola');
const KORBAN_ATAU_LIHAT = requirePermission('bencana.lihat', 'bencana.kelola', 'bencana.korban');

// ---- Rencana penanggulangan bencana (hospital disaster plan) -------------------------------
const skala = () => zx.num(z.number().int().min(0, 'Skala 0–3').max(3, 'Skala 0–3'));
const rencanaSchema = z.object({
  judul: zx.str(200, 'Judul rencana wajib diisi'),
  versi: zx.str(20, 'Versi wajib diisi'),
  ringkasan: zx.optStr(10_000),
  hva: z
    .array(
      z.object({
        ancaman: zx.str(100, 'Nama ancaman wajib diisi'),
        kategori: z.enum(['ALAM', 'TEKNOLOGI', 'MANUSIA', 'BAHAN_BERBAHAYA', 'KESEHATAN']).default('ALAM'),
        probabilitas: skala(),
        dampak_manusia: skala(),
        dampak_properti: skala(),
        dampak_layanan: skala(),
        kesiapan: skala(),
      }),
    )
    .max(50)
    .default([]),
  komando: z.array(z.object({ jabatan: zx.str(100, 'Jabatan wajib diisi'), nama: zx.str(150, 'Nama petugas wajib diisi'), telepon: zx.optStr(30), cadangan: zx.optStr(150) })).max(40).default([]),
  sumber_daya: zx.optStr(10_000),
  prosedur: zx.optStr(10_000),
});

const rapikanRencana = (r) => {
  if (!r) return r;
  const hva = (r.hva ?? []).map((h) => ({ ...h, skor: skorHva(h) })).sort((a, b) => b.skor - a.skor);
  return { ...r, hva, komando: r.komando ?? [], kedaluwarsa: r.status === 'DISAHKAN' && r.berlaku_sampai ? String(r.berlaku_sampai).slice(0, 10) < formatDate() : false };
};

bencanaRouter.get('/bencana/rencana', LIHAT, async (_req, res) => {
  const rows = await query('SELECT r.*, u.nama AS dibuat_oleh FROM bencana_rencana r LEFT JOIN pengguna u ON u.id = r.created_by ORDER BY FIELD(r.status, \'DISAHKAN\', \'DRAFT\', \'DICABUT\'), r.updated_at DESC');
  return ok(res, rows.map(rapikanRencana));
});
bencanaRouter.get('/bencana/rencana/:id', LIHAT, async (req, res) => {
  const r = await queryOne('SELECT r.*, u.nama AS dibuat_oleh FROM bencana_rencana r LEFT JOIN pengguna u ON u.id = r.created_by WHERE r.id = ?', [paramId(req)]);
  if (!r) throw NotFound('Rencana penanggulangan bencana');
  return ok(res, rapikanRencana(r));
});
bencanaRouter.post('/bencana/rencana', KELOLA, validate({ body: rencanaSchema }), async (req, res) => {
  const b = req.body;
  const r = await query('INSERT INTO bencana_rencana (judul, versi, ringkasan, hva, komando, sumber_daya, prosedur, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    b.judul, b.versi, b.ringkasan ?? null, JSON.stringify(b.hva), JSON.stringify(b.komando), b.sumber_daya ?? null, b.prosedur ?? null, req.user.id,
  ]);
  await audit(req, { aksi: 'CREATE', entitas: 'bencana_rencana', entitasId: r.insertId, data: { judul: b.judul, versi: b.versi } });
  return created(res, rapikanRencana(await queryOne('SELECT * FROM bencana_rencana WHERE id = ?', [r.insertId])));
});
bencanaRouter.patch('/bencana/rencana/:id', KELOLA, validate({ body: partialUpdate(rencanaSchema) }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT status FROM bencana_rencana WHERE id = ?', [id]);
  if (!row) throw NotFound('Rencana penanggulangan bencana');
  if (row.status !== 'DRAFT') throw Conflict('Rencana yang sudah disahkan/dicabut tidak dapat diubah — buat versi baru');
  const entries = Object.entries(req.body).filter(([, v]) => v !== undefined).map(([k, v]) => [k, k === 'hva' || k === 'komando' ? JSON.stringify(v) : v]);
  if (entries.length) await query(`UPDATE bencana_rencana SET ${entries.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'bencana_rencana', entitasId: id, data: { field: Object.keys(req.body) } });
  return ok(res, rapikanRencana(await queryOne('SELECT * FROM bencana_rencana WHERE id = ?', [id])));
});
bencanaRouter.post(
  '/bencana/rencana/:id/sahkan',
  KELOLA,
  validate({
    body: z
      .object({ tanggal_pengesahan: zx.dateLalu(), disahkan_oleh: zx.str(150, 'Nama pejabat pengesah wajib diisi'), berlaku_sampai: zx.date('Isi batas tinjauan ulang (YYYY-MM-DD)') })
      .refine((b) => b.berlaku_sampai > b.tanggal_pengesahan, { path: ['berlaku_sampai'], message: 'Batas tinjauan harus sesudah tanggal pengesahan' }),
  }),
  async (req, res) => {
    const id = paramId(req);
    await transaction(async (conn) => {
      const row = await queryOne('SELECT * FROM bencana_rencana WHERE id = ? FOR UPDATE', [id], conn);
      if (!row) throw NotFound('Rencana penanggulangan bencana');
      if (row.status !== 'DRAFT') throw Conflict('Hanya rencana berstatus draf yang dapat disahkan');
      if (!(row.hva ?? []).length) throw BadRequest('Lengkapi analisis kerentanan bahaya (HVA) sebelum disahkan');
      if (!(row.komando ?? []).length) throw BadRequest('Lengkapi struktur komando insiden sebelum disahkan');
      // Hanya satu rencana berlaku: versi lama otomatis dicabut.
      await query("UPDATE bencana_rencana SET status = 'DICABUT' WHERE status = 'DISAHKAN' AND id <> ?", [id], conn);
      await query("UPDATE bencana_rencana SET status = 'DISAHKAN', tanggal_pengesahan = ?, disahkan_oleh = ?, berlaku_sampai = ? WHERE id = ?", [
        req.body.tanggal_pengesahan, req.body.disahkan_oleh, req.body.berlaku_sampai, id,
      ], conn);
      await audit(req, { aksi: 'UPDATE', entitas: 'bencana_rencana', entitasId: id, data: { status: 'DISAHKAN', ...req.body } }, conn);
    });
    return ok(res, rapikanRencana(await queryOne('SELECT * FROM bencana_rencana WHERE id = ?', [id])));
  },
);
bencanaRouter.post('/bencana/rencana/:id/cabut', KELOLA, async (req, res) => {
  const id = paramId(req);
  const r = await query("UPDATE bencana_rencana SET status = 'DICABUT' WHERE id = ? AND status = 'DISAHKAN'", [id]);
  if (!r.affectedRows) throw Conflict('Rencana tidak ditemukan atau bukan berstatus disahkan');
  await audit(req, { aksi: 'UPDATE', entitas: 'bencana_rencana', entitasId: id, data: { status: 'DICABUT' } });
  return ok(res, { id });
});

// ---- Simulasi ---------------------------------------------------------------------------
/** Tahun wajar untuk jadwal simulasi: 2000 s.d. 5 tahun ke depan (cegah salah ketik mis. 0202 / 20266). */
const tahunWajar = (s) => Number(s.slice(0, 4)) >= 2000 && Number(s.slice(0, 4)) <= Number(formatDate().slice(0, 4)) + 5;
const simulasiSchema = z.object({
  rencana_id: zx.optId(),
  judul: zx.str(200, 'Judul simulasi wajib diisi'),
  jenis_ancaman: zx.str(100, 'Jenis ancaman wajib diisi'),
  metode: z.enum(['TABLETOP', 'FUNGSIONAL', 'SKALA_PENUH'], { error: 'Pilih metode simulasi' }).default('FUNGSIONAL'),
  tanggal_rencana: zx.date('Tanggal rencana wajib diisi').refine(tahunWajar, 'Tanggal rencana di luar rentang wajar (tahun 2000 s.d. 5 tahun ke depan)'),
  unit_terlibat: zx.optStr(255),
  skenario: zx.optStr(10_000),
});
const SELECT_SIM = 'SELECT s.*, r.judul AS rencana_judul, r.versi AS rencana_versi FROM bencana_simulasi s LEFT JOIN bencana_rencana r ON r.id = s.rencana_id';

bencanaRouter.get('/bencana/simulasi', LIHAT, validate({ query: z.object({ tahun: z.coerce.number().int().min(2000).max(2100).optional() }) }), async (req, res) => {
  const th = req.validQuery.tahun;
  const rows = await query(`${SELECT_SIM} ${th ? 'WHERE YEAR(s.tanggal_rencana) = ?' : ''} ORDER BY s.tanggal_rencana DESC, s.id DESC LIMIT 200`, th ? [th] : []);
  const terakhir = await queryOne("SELECT MAX(DATE(waktu_pelaksanaan)) AS tgl FROM bencana_simulasi WHERE status = 'TERLAKSANA'");
  return ok(res, { rows, terakhir_terlaksana: terakhir?.tgl ?? null });
});
bencanaRouter.post('/bencana/simulasi', KELOLA, validate({ body: simulasiSchema }), async (req, res) => {
  const b = req.body;
  if (b.rencana_id && !(await queryOne('SELECT id FROM bencana_rencana WHERE id = ?', [b.rencana_id]))) throw NotFound('Rencana penanggulangan bencana');
  const r = await query('INSERT INTO bencana_simulasi (rencana_id, judul, jenis_ancaman, metode, tanggal_rencana, unit_terlibat, skenario, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    b.rencana_id ?? null, b.judul, b.jenis_ancaman, b.metode, b.tanggal_rencana, b.unit_terlibat ?? null, b.skenario ?? null, req.user.id,
  ]);
  await audit(req, { aksi: 'CREATE', entitas: 'bencana_simulasi', entitasId: r.insertId, data: { judul: b.judul, tanggal_rencana: b.tanggal_rencana } });
  return created(res, await queryOne(`${SELECT_SIM} WHERE s.id = ?`, [r.insertId]));
});
bencanaRouter.patch('/bencana/simulasi/:id', KELOLA, validate({ body: partialUpdate(simulasiSchema) }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT status FROM bencana_simulasi WHERE id = ?', [id]);
  if (!row) throw NotFound('Simulasi');
  if (row.status !== 'TERJADWAL') throw Conflict('Rencana simulasi yang sudah terlaksana/batal tidak dapat diubah');
  if (req.body.rencana_id && !(await queryOne('SELECT id FROM bencana_rencana WHERE id = ?', [req.body.rencana_id]))) throw NotFound('Rencana penanggulangan bencana');
  const entries = Object.entries(req.body).filter(([, v]) => v !== undefined);
  if (entries.length) await query(`UPDATE bencana_simulasi SET ${entries.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'bencana_simulasi', entitasId: id, data: { field: Object.keys(req.body) } });
  return ok(res, await queryOne(`${SELECT_SIM} WHERE s.id = ?`, [id]));
});
bencanaRouter.post(
  '/bencana/simulasi/:id/laporan',
  KELOLA,
  validate({
    body: z.object({
      waktu_pelaksanaan: zx.datetimeLalu('Waktu pelaksanaan wajib diisi'),
      peserta_jumlah: zx.num(z.number().int('Jumlah peserta harus bilangan bulat').min(1, 'Minimal 1 peserta').max(10_000, 'Maksimal 10.000 peserta'), 'Jumlah peserta wajib diisi'),
      waktu_respon_menit: zx.optNum(z.number().int('Waktu respons harus bilangan bulat (menit)').min(0, 'Waktu respons tidak boleh negatif').max(1440, 'Waktu respons maksimal 1.440 menit (24 jam)')),
      nilai: z.enum(['BAIK', 'CUKUP', 'KURANG'], { error: 'Pilih penilaian' }),
      temuan: z.string({ error: 'Temuan wajib diisi' }).trim().min(5, 'Temuan minimal 5 karakter').max(10_000),
      rekomendasi: z.string({ error: 'Rekomendasi wajib diisi' }).trim().min(5, 'Rekomendasi minimal 5 karakter').max(10_000),
      tindak_lanjut: zx.optStr(10_000),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const row = await queryOne('SELECT status FROM bencana_simulasi WHERE id = ?', [id]);
    if (!row) throw NotFound('Simulasi');
    if (row.status === 'BATAL') throw Conflict('Simulasi sudah dibatalkan');
    const b = req.body;
    await query(
      "UPDATE bencana_simulasi SET status = 'TERLAKSANA', waktu_pelaksanaan = ?, peserta_jumlah = ?, waktu_respon_menit = ?, nilai = ?, temuan = ?, rekomendasi = ?, tindak_lanjut = ? WHERE id = ?",
      [b.waktu_pelaksanaan, b.peserta_jumlah, b.waktu_respon_menit ?? null, b.nilai, b.temuan, b.rekomendasi, b.tindak_lanjut ?? null, id],
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'bencana_simulasi', entitasId: id, data: { status: 'TERLAKSANA', nilai: b.nilai } });
    return ok(res, await queryOne(`${SELECT_SIM} WHERE s.id = ?`, [id]));
  },
);
bencanaRouter.post('/bencana/simulasi/:id/batal', KELOLA, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const r = await query("UPDATE bencana_simulasi SET status = 'BATAL', alasan_batal = ? WHERE id = ? AND status = 'TERJADWAL'", [req.body.alasan, id]);
  if (!r.affectedRows) throw Conflict('Simulasi tidak ditemukan atau bukan berstatus terjadwal');
  await audit(req, { aksi: 'UPDATE', entitas: 'bencana_simulasi', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } });
  return ok(res, { id });
});

// ---- Kejadian bencana & korban massal -----------------------------------------------------
const SELECT_KEJ = `SELECT k.*, u.nama AS unit_igd_nama, pj.nama AS penjamin_nama, r.judul AS rencana_judul,
       (SELECT COUNT(*) FROM bencana_korban b WHERE b.kejadian_id = k.id AND b.status_registrasi = 'TERDAFTAR') AS jumlah_korban
  FROM bencana_kejadian k JOIN unit u ON u.id = k.unit_igd_id JOIN penjamin pj ON pj.id = k.penjamin_id LEFT JOIN bencana_rencana r ON r.id = k.rencana_id`;

bencanaRouter.get('/bencana/kejadian', KORBAN_ATAU_LIHAT, validate({ query: z.object({ status: z.enum(['AKTIF', 'SELESAI']).optional() }) }), async (req, res) => {
  const st = req.validQuery.status;
  const rows = await query(`${SELECT_KEJ} ${st ? 'WHERE k.status = ?' : ''} ORDER BY k.status = 'AKTIF' DESC, k.mulai_at DESC LIMIT 100`, st ? [st] : []);
  return ok(res, rows.map((r) => ({ ...r, jumlah_korban: Number(r.jumlah_korban) })));
});

async function detailKejadian(id, user) {
  const k = await queryOne(`${SELECT_KEJ} WHERE k.id = ?`, [id]);
  if (!k) throw NotFound('Kejadian bencana');
  const korban = await query(
    `SELECT b.*, p.no_rm, p.nama AS pasien_nama, p.nik, kj.no_registrasi, kj.status AS kunjungan_status,
            (p.nik IS NOT NULL) AS teridentifikasi, uc.nama AS dicatat_oleh,
            (b.status_registrasi = 'PROSES' AND b.created_at < NOW() - INTERVAL 5 MINUTE) AS macet
       FROM bencana_korban b LEFT JOIN pasien p ON p.id = b.pasien_id LEFT JOIN kunjungan kj ON kj.id = b.kunjungan_id
       LEFT JOIN pengguna uc ON uc.id = b.created_by
      WHERE b.kejadian_id = ? ORDER BY b.no_urut`,
    [id],
  );
  const rekap = { MERAH: 0, KUNING: 0, HIJAU: 0, HITAM: 0 };
  const disposisi = {};
  for (const r of korban.filter((x) => x.status_registrasi === 'TERDAFTAR')) {
    rekap[r.triase] += 1;
    disposisi[r.disposisi] = (disposisi[r.disposisi] ?? 0) + 1;
  }
  return { ...k, jumlah_korban: Number(k.jumlah_korban), korban: maskPribadi(korban, user), rekap_triase: rekap, rekap_disposisi: disposisi };
}

bencanaRouter.get('/bencana/kejadian/:id', KORBAN_ATAU_LIHAT, async (req, res) => ok(res, await detailKejadian(paramId(req), req.user)));

bencanaRouter.post(
  '/bencana/kejadian',
  KELOLA,
  validate({
    body: z.object({
      nama: zx.str(200),
      jenis_ancaman: zx.str(100),
      lokasi: zx.optStr(255),
      mulai_at: zx.datetimeLalu('Waktu mulai wajib diisi'),
      unit_igd_id: zx.id('Unit IGD tujuan wajib dipilih'),
      penjamin_id: zx.id('Cara bayar bawaan wajib dipilih'),
      rencana_id: zx.optId(),
      catatan: zx.optStr(5000),
    }),
  }),
  async (req, res) => {
    const b = req.body;
    const unit = await queryOne('SELECT jenis, aktif FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_igd_id]);
    if (!unit || !unit.aktif || unit.jenis !== 'IGD') throw BadRequest('Unit tujuan harus Instalasi Gawat Darurat yang aktif');
    if (!(await queryOne('SELECT id FROM penjamin WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [b.penjamin_id]))) throw BadRequest('Penjamin tidak ditemukan / tidak aktif');
    if (b.rencana_id && !(await queryOne('SELECT id FROM bencana_rencana WHERE id = ?', [b.rencana_id]))) throw NotFound('Rencana penanggulangan bencana');
    const id = await transaction(async (conn) => {
      const tgl = formatDate().slice(2).replaceAll('-', '');
      const n = await nextNumber(conn, `BCN-${tgl}`);
      const kode = `B${tgl}${n}`.slice(0, 12);
      const r = await query(
        'INSERT INTO bencana_kejadian (kode, nama, jenis_ancaman, lokasi, mulai_at, unit_igd_id, penjamin_id, rencana_id, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [kode, b.nama, b.jenis_ancaman, b.lokasi ?? null, b.mulai_at, b.unit_igd_id, b.penjamin_id, b.rencana_id ?? null, b.catatan ?? null, req.user.id],
        conn,
      );
      await audit(req, { aksi: 'CREATE', entitas: 'bencana_kejadian', entitasId: r.insertId, data: { kode, nama: b.nama } }, conn);
      return r.insertId;
    });
    return created(res, await detailKejadian(id, req.user));
  },
);

bencanaRouter.post('/bencana/kejadian/:id/selesai', KELOLA, validate({ body: z.object({ ringkasan_akhir: zx.str(10_000, 'Ringkasan penanganan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const proses = await queryOne("SELECT COUNT(*) AS n FROM bencana_korban WHERE kejadian_id = ? AND status_registrasi = 'PROSES' AND created_at >= NOW() - INTERVAL 5 MINUTE", [id]);
  if (Number(proses.n)) throw Conflict('Masih ada registrasi korban yang sedang diproses — coba lagi sebentar');
  const r = await query("UPDATE bencana_kejadian SET status = 'SELESAI', selesai_at = NOW(), ringkasan_akhir = ? WHERE id = ? AND status = 'AKTIF'", [req.body.ringkasan_akhir, id]);
  if (!r.affectedRows) throw Conflict('Kejadian tidak ditemukan atau sudah selesai');
  await audit(req, { aksi: 'UPDATE', entitas: 'bencana_kejadian', entitasId: id, data: { status: 'SELESAI' } });
  return ok(res, await detailKejadian(id, req.user));
});

const korbanSchema = z.object({
  triase: z.enum(['MERAH', 'KUNING', 'HIJAU', 'HITAM'], { error: 'Pilih kategori triase' }),
  jenis_kelamin: z.enum(['L', 'P'], { error: 'Pilih jenis kelamin' }),
  perkiraan_umur: zx.num(z.number().int().min(0, 'Umur 0–120').max(120, 'Umur 0–120')),
  ciri_ciri: zx.optStr(255),
  no_tag: z.preprocess((v) => (v === '' ? null : v), z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,30}$/, 'Nomor tag: huruf, angka, strip').nullable().optional()),
});

/**
 * Registrasi satu korban: (1) pesan nomor urut + baris PROSES (transaksi kecil, kunci kejadian),
 * (2) daftar IGD lewat kunjungan.service (pasien baru tanpa NIK), (3) tautkan pasien & kunjungan.
 * Bila (2) gagal, baris PROSES dihapus (tidak ada korban "setengah jadi").
 */
async function registrasiKorban(kej, k, caraMasuk, user) {
  const { korbanId, noUrut, noTag } = await transaction(async (conn) => {
    const row = await queryOne('SELECT status FROM bencana_kejadian WHERE id = ? FOR UPDATE', [kej.id], conn);
    if (row.status !== 'AKTIF') throw Conflict('Kejadian bencana sudah ditutup');
    const { n } = await queryOne('SELECT COALESCE(MAX(no_urut), 0) + 1 AS n FROM bencana_korban WHERE kejadian_id = ?', [kej.id], conn);
    const tag = k.no_tag ?? `${kej.kode}-${String(n).padStart(3, '0')}`;
    if (await queryOne('SELECT id FROM bencana_korban WHERE kejadian_id = ? AND no_tag = ?', [kej.id, tag], conn)) throw Conflict(`Nomor tag ${tag} sudah dipakai`);
    const r = await query(
      'INSERT INTO bencana_korban (kejadian_id, no_urut, no_tag, triase, jenis_kelamin, perkiraan_umur, ciri_ciri, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [kej.id, n, tag, k.triase, k.jenis_kelamin, k.perkiraan_umur, k.ciri_ciri ?? null, user.id],
      conn,
    );
    return { korbanId: r.insertId, noUrut: n, noTag: tag };
  });
  try {
    const body = daftarSchema.parse({
      jenis: 'IGD',
      unit_id: kej.unit_igd_id,
      penjamin_id: kej.penjamin_id,
      cara_masuk: caraMasuk,
      is_prioritas: k.triase === 'MERAH',
      keluhan_utama: `Korban ${kej.nama} (${kej.kode}) — triase ${k.triase}`.slice(0, 500),
      catatan: `Registrasi korban massal, tag ${noTag}${k.ciri_ciri ? ` · ciri: ${k.ciri_ciri}` : ''}`.slice(0, 500),
      pasien_baru: {
        nama: `KORBAN ${kej.kode} ${String(noUrut).padStart(3, '0')}`,
        jenis_kelamin: k.jenis_kelamin,
        tanggal_lahir: tanggalLahirPerkiraan(k.perkiraan_umur, formatDate()),
        catatan: `Identitas sementara — korban ${kej.nama} (${kej.kode}), tag ${noTag}. Umur perkiraan ${k.perkiraan_umur} th.${k.ciri_ciri ? ` Ciri: ${k.ciri_ciri}` : ''} Lengkapi identitas & gabungkan bila pasien lama.`.slice(0, 2000),
      },
    });
    const hasil = await kunjunganService.daftar(body, user);
    const kj = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [hasil.id]);
    await query("UPDATE bencana_korban SET status_registrasi = 'TERDAFTAR', pasien_id = ?, kunjungan_id = ? WHERE id = ?", [kj.pasien_id, hasil.id, korbanId]);
    return { korban_id: korbanId, no_urut: noUrut, no_tag: noTag, kunjungan_id: hasil.id, no_registrasi: hasil.no_registrasi, pasien_id: kj.pasien_id };
  } catch (err) {
    await query("DELETE FROM bencana_korban WHERE id = ? AND status_registrasi = 'PROSES'", [korbanId]).catch(() => {});
    throw err;
  }
}

bencanaRouter.post(
  '/bencana/kejadian/:id/korban',
  KORBAN,
  validate({
    body: z.object({
      cara_masuk: z.enum(['DATANG_SENDIRI', 'AMBULANS', 'DIANTAR_POLISI', 'RUJUKAN_FKRTL', 'RUJUKAN_FKTP']).default('AMBULANS'),
      korban: z.array(korbanSchema).min(1, 'Isi minimal satu korban').max(30, 'Maksimal 30 korban per kirim'),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const kej = await queryOne('SELECT * FROM bencana_kejadian WHERE id = ?', [id]);
    if (!kej) throw NotFound('Kejadian bencana');
    if (kej.status !== 'AKTIF') throw Conflict('Kejadian bencana sudah ditutup');
    const tags = req.body.korban.map((k) => k.no_tag).filter(Boolean);
    if (new Set(tags).size !== tags.length) throw BadRequest('Nomor tag ganda dalam satu kiriman');
    const berhasil = [];
    const gagal = [];
    // Berurutan: tiap korban transaksi sendiri → satu kegagalan tidak membatalkan korban lain.
    for (const [i, k] of req.body.korban.entries()) {
      try {
        berhasil.push({ baris: i + 1, ...(await registrasiKorban(kej, k, req.body.cara_masuk, req.user)) });
      } catch (err) {
        const pesan = err instanceof AppError ? err.message : err?.issues ? err.issues.map((x) => x.message).join(', ') : 'Gagal mendaftarkan korban';
        gagal.push({ baris: i + 1, pesan });
        if (!(err instanceof AppError) && !err?.issues) console.error('[bencana korban]', err);
      }
    }
    await audit(req, { aksi: 'CREATE', entitas: 'bencana_korban', entitasId: id, data: { berhasil: berhasil.map((b) => b.korban_id), gagal: gagal.length } });
    if (!berhasil.length) throw Conflict(`Registrasi korban gagal: ${gagal.map((g) => g.pesan).join('; ')}`);
    return created(res, { berhasil, gagal, kejadian: await detailKejadian(id, req.user) });
  },
);

bencanaRouter.patch(
  '/bencana/korban/:id',
  KORBAN,
  validate({
    body: partialUpdate(
      z.object({
        triase: z.enum(['MERAH', 'KUNING', 'HIJAU', 'HITAM']),
        disposisi: z.enum(['IGD', 'RAWAT_INAP', 'OPERASI', 'RUJUK', 'PULANG', 'MENINGGAL']),
        ciri_ciri: zx.optStr(255),
        catatan: zx.optStr(255),
      }),
    ),
  }),
  async (req, res) => {
    const id = paramId(req);
    const row = await queryOne('SELECT kejadian_id, status_registrasi FROM bencana_korban WHERE id = ?', [id]);
    if (!row) throw NotFound('Korban');
    if (row.status_registrasi !== 'TERDAFTAR') throw Conflict('Registrasi korban belum selesai');
    const entries = Object.entries(req.body).filter(([, v]) => v !== undefined);
    if (entries.length) await query(`UPDATE bencana_korban SET ${entries.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'bencana_korban', entitasId: id, data: req.body });
    return ok(res, await detailKejadian(row.kejadian_id, req.user));
  },
);

bencanaRouter.delete('/bencana/korban/:id', KORBAN, async (req, res) => {
  const id = paramId(req);
  const r = await query("DELETE FROM bencana_korban WHERE id = ? AND status_registrasi = 'PROSES' AND kunjungan_id IS NULL AND created_at < NOW() - INTERVAL 5 MINUTE", [id]);
  if (!r.affectedRows) throw Conflict('Hanya registrasi korban yang macet (> 5 menit tanpa kunjungan) yang dapat dihapus');
  await audit(req, { aksi: 'DELETE', entitas: 'bencana_korban', entitasId: id, data: { waktu: formatDateTime() } });
  return ok(res, { id });
});
