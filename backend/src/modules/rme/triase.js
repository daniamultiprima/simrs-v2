/**
 * TRIASE IGD (skala 5 tingkat ATS/ESI).
 *
 *   GET  /rme/kunjungan/:kid/triase    riwayat triase (terbaru dulu; triase ulang diperbolehkan)
 *   POST /rme/kunjungan/:kid/triase    catat triase
 *
 * Triase pertama mengubah status kunjungan MENUNGGU → TRIASE, sehingga
 * worklist IGD otomatis mengurutkan pasien berdasarkan kegawatan.
 *
 * CARA DATANG = kode referensi CARA_DATANG_IGD yang aktif (migrasi 815): DATANG_SENDIRI,
 * DIANTAR_KELUARGA, AMBULANS_RS, AMBULANS_LUAR (118/PSC), RUJUKAN_FASKES, POLISI, LAINNYA
 * (wajib keterangan di data.cara_datang_lainnya). Mobilisasi saat tiba (kursi roda/brankar) di
 * data.mobilisasi. SATUSEHAT: kode AMBULANS_* → sarana transportasi "Ambulans" bila
 * data.transportasi kosong (satusehat/bundle.builder.js transportasiTriase).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertKunjunganAktif, assertTransition } from '../kunjungan/kunjungan.helpers.js';
import { notifyRme, now } from './rme.common.js';

const triaseSchema = z.object({
  waktu: zx.datetimeLalu().optional(),
  level: zx.num(z.number().int().min(1, 'Level 1–5').max(5, 'Level 1–5'), 'Level triase wajib dipilih'),
  cara_datang: zx.optStr(40),
  keluhan: zx.str(500, 'Keluhan utama wajib diisi'),
  // Detail A-B-C-D-E, mekanisme cedera, dsb. Dibatasi agar tidak menampung data sembarangan.
  data: z
    .record(z.string().max(40), z.union([z.string().max(1000), z.number(), z.boolean(), z.array(z.string().max(200)).max(30), z.null()]))
    .refine((o) => Object.keys(o).length <= 60, 'Terlalu banyak isian')
    .optional(),
  petugas_id: zx.optId(),
});

// Label cara datang ikut dikirim (termasuk kode lama yang sudah dinonaktifkan) → riwayat & cetak tetap terbaca.
const SELECT = `SELECT t.*, n.nama AS petugas_nama, rcd.nama AS cara_datang_nama
  FROM triase t LEFT JOIN nakes n ON n.id = t.petugas_id
  LEFT JOIN referensi rcd ON rcd.kategori = 'CARA_DATANG_IGD' AND rcd.kode = t.cara_datang`;

export const triaseRouter = Router();

triaseRouter.get('/kunjungan/:kid/triase', requirePermission('rme.lihat'), async (req, res) => {
  const rows = await query(`${SELECT} WHERE t.kunjungan_id = ? ORDER BY t.waktu DESC, t.id DESC`, [paramId(req, 'kid')]);
  return ok(res, rows);
});

triaseRouter.post('/kunjungan/:kid/triase', requirePermission('rme.tulis', 'igd.layani'), validate({ body: triaseSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const d = req.body;
  if (d.cara_datang) {
    const ref = await queryOne("SELECT kode FROM referensi WHERE kategori = 'CARA_DATANG_IGD' AND kode = ? AND aktif = 1", [d.cara_datang]);
    if (!ref) throw ValidationError({ cara_datang: 'Cara datang tidak dikenal — pilih dari daftar' });
    const lain = typeof d.data?.cara_datang_lainnya === 'string' ? d.data.cara_datang_lainnya.trim() : '';
    if (d.cara_datang === 'LAINNYA' && !lain) throw ValidationError({ cara_datang_lainnya: 'Sebutkan cara datang "Lainnya"' });
  }

  const { id, k } = await transaction(async (conn) => {
    const k = await assertKunjunganAktif(kid, conn);
    if (k.jenis !== 'IGD') throw Conflict('Triase hanya untuk kunjungan Gawat Darurat');
    // Kunci baris kunjungan agar dua petugas yang menyimpan bersamaan tidak bentrok status.
    const cur = await queryOne('SELECT status FROM kunjungan WHERE id = ? FOR UPDATE', [kid], conn);
    const r = await query(
      'INSERT INTO triase (kunjungan_id, waktu, level, cara_datang, keluhan, data, petugas_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [kid, d.waktu ?? now(), d.level, d.cara_datang ?? null, d.keluhan, d.data ? JSON.stringify(d.data) : null, req.user.nakesId ?? d.petugas_id ?? null, req.user.id],
      conn,
    );
    if (cur.status === 'MENUNGGU') {
      assertTransition('MENUNGGU', 'TRIASE');
      await query("UPDATE kunjungan SET status = 'TRIASE' WHERE id = ?", [kid], conn);
    }
    // Keluhan utama kunjungan diisi dari triase jika masih kosong.
    await query('UPDATE kunjungan SET keluhan_utama = COALESCE(NULLIF(keluhan_utama, \'\'), ?) WHERE id = ?', [d.keluhan.slice(0, 500), kid], conn);
    return { id: r.insertId, k };
  });

  notifyRme(k, 'triase');
  await audit(req, { aksi: 'CREATE', entitas: 'triase', entitasId: id, data: { kunjungan_id: kid, level: d.level } });
  return created(res, await queryOne(`${SELECT} WHERE t.id = ?`, [id]));
});
