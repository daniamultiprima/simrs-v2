/**
 * KOREKSI DATA — /api/v1/koreksi  (pengganti "Edit Tgl Registrasi & Tindakan" v1)
 *
 *   GET    /cari?q=                         cari kunjungan (no. registrasi / No. RM / nama)
 *   GET    /kunjungan/:id                   data yang dapat dikoreksi + tindakan + riwayat koreksi
 *   POST   /                                { entitas, entitas_id, field, nilai_baru, alasan }
 *
 * Aturan:
 *  - Hanya izin rm.koreksi (Admin RS / Rekam Medis yang ditunjuk).
 *  - Alasan wajib; nilai sebelum & sesudah tersimpan (koreksi_data + audit_log).
 *  - DITOLAK bila klaim JKN sudah FINAL/terkirim/dibayar atau tagihan sudah LUNAS,
 *    kecuali Super Admin (untuk mencegah selisih dengan data yang sudah ditagihkan).
 *  - Urutan waktu harus logis: daftar ≤ mulai ≤ selesai, dan tidak di masa depan.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { isSuperUser } from '../klinis-common/akses.js';
import { assertAksesKunjungan, getKunjungan, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { maskPribadi } from '../../core/mask.js';
import { hasPermission } from '../../config/permissions.js';

const router = Router();
router.use(requireAuth, requirePermission('rm.koreksi'));

/** Field yang boleh dikoreksi per entitas. */
export const FIELD_KOREKSI = {
  kunjungan: ['waktu_daftar', 'waktu_mulai', 'waktu_selesai'],
  tindakan: ['waktu'],
};

const KLAIM_TERKUNCI = ['FINAL', 'TERKIRIM', 'LAYAK', 'PENDING', 'DISPUTE', 'TIDAK_LAYAK', 'DIBAYAR'];

async function statusKunci(kunjunganId, conn) {
  const tagihan = await queryOne('SELECT status FROM tagihan WHERE kunjungan_id = ?', [kunjunganId], conn);
  let klaim = null;
  try {
    klaim = await queryOne('SELECT status FROM klaim WHERE kunjungan_id = ?', [kunjunganId], conn);
  } catch {
    klaim = null; // modul klaim belum terpasang
  }
  const alasan = [];
  if (tagihan?.status === 'LUNAS') alasan.push('tagihan sudah LUNAS');
  if (klaim && KLAIM_TERKUNCI.includes(klaim.status)) alasan.push(`klaim JKN berstatus ${klaim.status}`);
  return { terkunci: alasan.length > 0, alasan, tagihan: tagihan?.status ?? null, klaim: klaim?.status ?? null };
}

router.get('/cari', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  if (q.length < 2) return ok(res, []);
  // Penyaringan akses di SQL: unit kerja (bila dibatasi) & pasien rahasia (perlu izin akses.rahasia).
  const where = ['(k.no_registrasi LIKE ? OR p.no_rm LIKE ? OR p.nama LIKE ?)'];
  const params = [likeParam(q), likeParam(q), likeParam(q.toUpperCase())];
  if (isUnitRestricted(req.user)) {
    where.push('k.unit_id IN (?)');
    params.push(req.user.unitIds.map(Number));
  }
  if (!hasPermission(req.user.izin, 'akses.rahasia')) where.push('p.is_rahasia = 0');
  const rows = await query(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.waktu_selesai, p.no_rm, p.nama AS pasien_nama, u.nama AS unit_nama
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id
      WHERE ${where.join(' AND ')} ORDER BY k.waktu_daftar DESC LIMIT 30`,
    params,
  );
  return ok(res, maskPribadi(rows, req.user));
});

router.get('/kunjungan/:id', async (req, res) => {
  const k = await getKunjungan(paramId(req));
  await assertAksesKunjungan(req.user, k, { aksi: 'BACA', req });
  const tindakan = await query(
    `SELECT t.id, t.waktu, t.qty, t.tarif, l.nama AS layanan_nama FROM tindakan t JOIN layanan l ON l.id = t.layanan_id
      WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL ORDER BY t.waktu`,
    [k.id],
  );
  const riwayat = await query(
    `SELECT kd.*, u.nama AS pengguna_nama FROM koreksi_data kd JOIN pengguna u ON u.id = kd.pengguna_id
      WHERE (kd.entitas = 'kunjungan' AND kd.entitas_id = ?) OR (kd.entitas = 'tindakan' AND kd.entitas_id IN (SELECT id FROM tindakan WHERE kunjungan_id = ?))
      ORDER BY kd.id DESC`,
    [k.id, k.id],
  );
  return ok(res, {
    kunjungan: { id: k.id, no_registrasi: k.no_registrasi, jenis: k.jenis, status: k.status, waktu_daftar: k.waktu_daftar, waktu_mulai: k.waktu_mulai, waktu_selesai: k.waktu_selesai, no_rm: k.no_rm, pasien_nama: k.pasien_nama },
    tindakan,
    kunci: await statusKunci(k.id),
    riwayat,
  });
});

const koreksiSchema = z.object({
  entitas: z.enum(['kunjungan', 'tindakan']),
  entitas_id: zx.id(),
  field: z.string().max(40),
  nilai_baru: zx.datetime('Waktu baru wajib diisi'),
  alasan: zx.str(255, 'Alasan koreksi wajib diisi').refine((s) => s.length >= 10, 'Alasan minimal 10 karakter (jelaskan kesalahan & dasar koreksi)'),
});

const t = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : null);

router.post('/', validate({ body: koreksiSchema }), async (req, res) => {
  const b = req.body;
  if (!FIELD_KOREKSI[b.entitas].includes(b.field)) throw ValidationError({ field: `Field ${b.field} tidak dapat dikoreksi` });
  if (t(b.nilai_baru) > Date.now() + 5 * 60_000) throw ValidationError({ nilai_baru: 'Waktu tidak boleh di masa depan' });

  const hasil = await transaction(async (conn) => {
    let kunjunganId;
    let lama;
    if (b.entitas === 'kunjungan') {
      const k = await queryOne('SELECT * FROM kunjungan WHERE id = ? FOR UPDATE', [b.entitas_id], conn);
      if (!k) throw NotFound('Kunjungan');
      kunjunganId = k.id;
      lama = k[b.field];
      // Validasi urutan waktu dengan nilai baru.
      const v = { waktu_daftar: k.waktu_daftar, waktu_mulai: k.waktu_mulai, waktu_selesai: k.waktu_selesai, [b.field]: b.nilai_baru };
      if (v.waktu_mulai && t(v.waktu_mulai) < t(v.waktu_daftar)) throw ValidationError({ nilai_baru: 'Waktu mulai dilayani tidak boleh sebelum waktu daftar' });
      if (v.waktu_selesai && t(v.waktu_selesai) < t(v.waktu_mulai ?? v.waktu_daftar)) throw ValidationError({ nilai_baru: 'Waktu selesai tidak boleh sebelum waktu daftar/mulai' });
      if (b.field === 'waktu_selesai' && !k.waktu_selesai) throw Conflict('Kunjungan belum selesai — waktu selesai diisi saat pemulangan');
      if (b.field === 'waktu_mulai' && !k.waktu_mulai) throw Conflict('Kunjungan belum mulai dilayani — waktu mulai diisi saat pelayanan dimulai');
      if (b.field === 'waktu_selesai' && k.status === 'BATAL') throw Conflict('Waktu pembatalan kunjungan tidak dapat dikoreksi');
    } else {
      const tin = await queryOne('SELECT t.*, k.waktu_daftar FROM tindakan t JOIN kunjungan k ON k.id = t.kunjungan_id WHERE t.id = ? AND t.deleted_at IS NULL FOR UPDATE', [b.entitas_id], conn);
      if (!tin) throw NotFound('Tindakan');
      kunjunganId = tin.kunjungan_id;
      lama = tin.waktu;
      if (t(b.nilai_baru) < t(tin.waktu_daftar) - 60_000) throw ValidationError({ nilai_baru: 'Waktu tindakan tidak boleh sebelum waktu daftar kunjungan' });
    }
    const k = await getKunjungan(kunjunganId, conn);
    await assertAksesKunjungan(req.user, k, { aksi: 'TULIS', req });
    const kunci = await statusKunci(kunjunganId, conn);
    if (kunci.terkunci && !isSuperUser(req.user)) throw Conflict(`Data tidak dapat dikoreksi karena ${kunci.alasan.join(' dan ')}. Hubungi Super Admin.`);
    if (String(lama ?? '') === b.nilai_baru) throw ValidationError({ nilai_baru: 'Nilai baru sama dengan nilai lama' });

    await query(`UPDATE ${b.entitas} SET ${b.field} = ? WHERE id = ?`, [b.nilai_baru, b.entitas_id], conn);
    // Item tagihan dari tindakan ikut menyesuaikan waktunya.
    if (b.entitas === 'tindakan') await query("UPDATE tagihan_item SET waktu = ? WHERE ref_tipe = 'tindakan' AND ref_id = ?", [b.nilai_baru, b.entitas_id], conn);
    await query('INSERT INTO koreksi_data (entitas, entitas_id, field, nilai_lama, nilai_baru, alasan, pengguna_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [b.entitas, b.entitas_id, b.field, lama == null ? null : String(lama), b.nilai_baru, b.alasan, req.user.id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: b.entitas, entitasId: b.entitas_id, data: { koreksi: b.field, sebelum: lama, sesudah: b.nilai_baru, alasan: b.alasan, override_kunci: kunci.terkunci } }, conn);
    return { kunjunganId, lama };
  });
  return ok(res, { ...hasil, field: b.field, nilai_baru: b.nilai_baru });
});

export default { prefix: '/koreksi', router };
