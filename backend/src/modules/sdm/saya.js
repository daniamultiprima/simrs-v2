/**
 * LAYANAN MANDIRI PEGAWAI — /api/v1/sdm/saya
 * Cukup login; data diambil dari pegawai yang terhubung dengan akun (pengguna_id).
 *
 *   GET /           profil singkat + saldo cuti + kredensial + ringkasan pengajuan
 *                   (akun yang belum terhubung data pegawai → 200 { terhubung: false }, bukan galat,
 *                    agar halaman /saya bisa menampilkan keadaan informatif tanpa galat di console)
 *   GET /jadwal?bulan=YYYY-MM
 *   GET /pengajuan  cuti, lembur, tukar dinas milik saya
 *   GET /slip       daftar slip gaji (hanya periode yang sudah disetujui/dikunci)
 */
import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { ok, likeParam } from '../../core/http.js';
import { BadRequest } from '../../core/errors.js';
import { NAMA_PEGAWAI_SQL, pegawaiSaya, ymd } from './common.js';
import { ringkasanSaldo } from './pengajuan.js';

export const sayaRouter = Router();

sayaRouter.get('/', async (req, res) => {
  const p = await queryOne('SELECT id FROM sdm_pegawai WHERE pengguna_id = ? AND deleted_at IS NULL', [req.user.id]);
  if (!p) return ok(res, { terhubung: false });
  const [detail] = await query(
    `SELECT p.id, p.nip, ${NAMA_PEGAWAI_SQL('p')} AS nama_lengkap, p.jenis_kelamin, p.status_kepegawaian, p.ptkp,
            DATE_FORMAT(p.tanggal_masuk, '%Y-%m-%d') AS tanggal_masuk, u.nama AS unit_nama, j.nama AS jabatan_nama, a.nama AS atasan_nama,
            p.no_hp, p.email, p.no_bpjs_kes, p.no_bpjs_tk, p.bank_nama, CONCAT('••••', RIGHT(p.bank_rekening, 4)) AS bank_rekening
       FROM sdm_pegawai p LEFT JOIN unit u ON u.id = p.unit_id LEFT JOIN sdm_jabatan j ON j.id = p.jabatan_id LEFT JOIN sdm_pegawai a ON a.id = p.atasan_pegawai_id
      WHERE p.id = ?`,
    [p.id],
  );
  const [saldo, kredensial] = await Promise.all([
    ringkasanSaldo(p.id, new Date().getFullYear()),
    query(
      "SELECT jenis, nomor, DATE_FORMAT(berlaku_sampai, '%Y-%m-%d') AS berlaku_sampai, DATEDIFF(berlaku_sampai, CURDATE()) AS sisa_hari FROM sdm_kredensial WHERE pegawai_id = ? AND deleted_at IS NULL ORDER BY jenis",
      [p.id],
    ),
  ]);
  return ok(res, { terhubung: true, ...detail, saldo, kredensial });
});

sayaRouter.get('/jadwal', async (req, res) => {
  const p = await pegawaiSaya(req.user);
  const bulan = String(req.query.bulan ?? ymd(new Date()).slice(0, 7));
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan)) throw BadRequest('Format bulan YYYY-MM');
  const [y, m] = bulan.split('-').map(Number);
  const rows = await query(
    `SELECT j.id, DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tanggal, s.kode, s.nama, s.jam_mulai, s.jam_selesai, s.is_libur, s.warna, j.status, u.nama AS unit_nama
       FROM sdm_jadwal j JOIN sdm_shift s ON s.id = j.shift_id LEFT JOIN unit u ON u.id = j.unit_id
      WHERE j.pegawai_id = ? AND j.tanggal BETWEEN ? AND ? AND j.status = 'TERBIT' ORDER BY j.tanggal, s.jam_mulai`,
    [p.id, `${bulan}-01`, ymd(new Date(y, m, 0))],
  );
  const libur = await query("SELECT DATE_FORMAT(tanggal, '%Y-%m-%d') AS tanggal, nama FROM sdm_hari_libur WHERE tanggal BETWEEN ? AND ?", [`${bulan}-01`, ymd(new Date(y, m, 0))]);
  return ok(res, { bulan, jadwal: rows, libur });
});

/** Rekan satu unit (untuk memilih pengganti cuti / tukar dinas) — format { value, label }. */
sayaRouter.get('/rekan', async (req, res) => {
  const p = await pegawaiSaya(req.user);
  const q = String(req.query.q ?? '').trim();
  const rows = await query(
    `SELECT r.id AS value, CONCAT(${NAMA_PEGAWAI_SQL('r')}, ' — ', COALESCE(j.nama, r.nip)) AS label
       FROM sdm_pegawai r LEFT JOIN sdm_jabatan j ON j.id = r.jabatan_id
      WHERE r.unit_id <=> ? AND r.id <> ? AND r.aktif = 1 AND r.deleted_at IS NULL AND r.nama LIKE ?
      ORDER BY r.nama LIMIT 30`,
    [p.unit_id, p.id, likeParam(q)],
  );
  return ok(res, rows);
});

sayaRouter.get('/pengajuan', async (req, res) => {
  const p = await pegawaiSaya(req.user);
  const [cuti, lembur, tukar] = await Promise.all([
    query(
      `SELECT c.id, jc.nama AS jenis_nama, DATE_FORMAT(c.tanggal_mulai, '%Y-%m-%d') AS tanggal_mulai, DATE_FORMAT(c.tanggal_selesai, '%Y-%m-%d') AS tanggal_selesai,
              c.jumlah_hari, c.alasan, c.status, c.catatan_persetujuan, c.created_at
         FROM sdm_cuti c JOIN sdm_jenis_cuti jc ON jc.id = c.jenis_cuti_id WHERE c.pegawai_id = ? ORDER BY c.id DESC LIMIT 100`,
      [p.id],
    ),
    query(
      `SELECT l.id, DATE_FORMAT(l.tanggal, '%Y-%m-%d') AS tanggal, l.jam_mulai, l.jam_selesai, l.durasi_menit, l.jenis_hari, l.alasan, l.status, l.upah,
              l.periode_id, gp.status AS periode_status
         FROM sdm_lembur l LEFT JOIN gaji_periode gp ON gp.id = l.periode_id WHERE l.pegawai_id = ? ORDER BY l.id DESC LIMIT 100`,
      [p.id],
    ),
    query(
      `SELECT t.id, DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tanggal, s.kode AS shift_kode, ${NAMA_PEGAWAI_SQL('pg')} AS pengganti_nama, t.alasan, t.status
         FROM sdm_tukar_dinas t JOIN sdm_jadwal j ON j.id = t.jadwal_id JOIN sdm_shift s ON s.id = j.shift_id JOIN sdm_pegawai pg ON pg.id = t.pengganti_id
        WHERE t.pemohon_id = ? ORDER BY t.id DESC LIMIT 100`,
      [p.id],
    ),
  ]);
  return ok(res, { pegawai_id: p.id, cuti, lembur, tukar });
});

sayaRouter.get('/slip', async (req, res) => {
  const p = await pegawaiSaya(req.user);
  const rows = await query(
    `SELECT s.id, g.tahun, g.bulan, DATE_FORMAT(g.tanggal_bayar, '%Y-%m-%d') AS tanggal_bayar, s.total_pendapatan, s.total_potongan, s.neto
       FROM gaji_slip s JOIN gaji_periode g ON g.id = s.periode_id
      WHERE s.pegawai_id = ? AND g.status IN ('DISETUJUI','DIKUNCI') ORDER BY g.tahun DESC, g.bulan DESC LIMIT 36`,
    [p.id],
  );
  return ok(res, rows);
});
