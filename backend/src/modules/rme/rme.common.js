/**
 * Helper bersama untuk seluruh sub-modul RME.
 */
import { z } from 'zod';
import { Conflict, Forbidden, ValidationError } from '../../core/errors.js';
import { formatDateTime } from '../../utils/date.js';
import { emitTo } from '../../realtime/socket.js';

/** Batas waktu (jam) penulis boleh mengubah catatan medisnya sendiri. */
export const EDIT_WINDOW_HOURS = 24;

/** Parse "YYYY-MM-DD HH:mm:ss" (string dari MySQL) sebagai waktu lokal. */
export const parseDbDate = (s) => (s ? new Date(String(s).replace(' ', 'T')) : null);

/** Waktu sekarang dalam format DATETIME MySQL. */
export const now = () => formatDateTime(new Date());

/** Apakah pengguna superadmin (izin "*")? */
export const isSuper = (req) => Array.isArray(req.user?.izin) && req.user.izin.includes('*');

/**
 * Pastikan catatan boleh diubah/dihapus oleh pengguna ini:
 *  - hanya penulisnya sendiri (created_by = akun yang login)
 *  - dalam batas EDIT_WINDOW_HOURS sejak dibuat
 * Rekam medis adalah dokumen hukum: catatan orang lain tidak boleh diubah,
 * walaupun oleh admin. Koreksi dilakukan dengan catatan baru.
 */
export function assertAuthorWindow(row, req, what = 'Catatan') {
  if (Number(row.created_by) !== Number(req.user.id)) {
    throw Forbidden(`${what} hanya dapat diubah/dihapus oleh penulisnya sendiri`);
  }
  const created = parseDbDate(row.created_at);
  if (created && Date.now() - created.getTime() > EDIT_WINDOW_HOURS * 3_600_000) {
    throw Conflict(`${what} sudah lewat ${EDIT_WINDOW_HOURS} jam sehingga terkunci. Tambahkan catatan koreksi baru.`);
  }
}

/**
 * Tentukan nakes penulis/petugas: akun yang tertaut ke data nakes dipakai
 * otomatis. Akun tanpa tautan nakes (mis. admin) wajib mengisi `fallbackId`.
 */
export function resolveNakes(req, fallbackId, label = 'Petugas') {
  const id = req.user.nakesId ?? fallbackId ?? null;
  if (!id) {
    throw ValidationError({ petugas_id: `${label} wajib dipilih (akun Anda belum ditautkan ke data tenaga kesehatan)` });
  }
  return Number(id);
}

/** Skema alasan untuk penghapusan data klinis (soft delete). */
export const alasanSchema = z.object({
  alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(3, 'Alasan minimal 3 karakter').max(255),
});

/** Beritahu layar lain bahwa data RME kunjungan ini berubah. */
export function notifyRme(kunjungan, tipe) {
  emitTo(`kunjungan:${kunjungan.id}`, 'rme:update', { kunjunganId: kunjungan.id, tipe });
  emitTo(`unit:${kunjungan.unit_id}`, 'kunjungan:update', { id: kunjungan.id, tipe });
}

// =============================================================================
// KEAMANAN: penjaga akses RME untuk SEMUA route di /api/v1/rme
// =============================================================================
import { queryOne as _q } from '../../db/pool.js';
import { assertAksesKunjungan } from '../kunjungan/kunjungan.helpers.js';

/** Peta segmen URL → tabel yang punya kolom kunjungan_id. */
const ENTITAS_RME = {
  ttv: 'tanda_vital',
  triase: 'triase',
  cppt: 'cppt',
  asesmen: 'asesmen',
  diagnosa: 'diagnosa',
  prosedur: 'prosedur',
  tindakan: 'tindakan',
};

/**
 * Middleware: tentukan kunjungan yang disentuh request lalu periksa hak akses
 * (pembatasan unit, pasien rahasia, log akses). Pola yang dikenali:
 *   /kunjungan/:kid/...      → kunjungan langsung
 *   /<entitas>/:id[/...]     → cari kunjungan_id dari tabel entitas
 * Route lain (daftar template formulir, daftar verifikasi CPPT) diteruskan —
 * handler-nya tetap memakai izin & filter masing-masing.
 */
export async function rmeAccessGuard(req, _res, next) {
  const seg = req.path.split('/').filter(Boolean);
  let kid = null;
  if (seg[0] === 'kunjungan' && /^\d+$/.test(seg[1] ?? '')) kid = Number(seg[1]);
  else if (ENTITAS_RME[seg[0]] && /^\d+$/.test(seg[1] ?? '')) {
    const row = await _q(`SELECT kunjungan_id FROM ${ENTITAS_RME[seg[0]]} WHERE id = ?`, [Number(seg[1])]);
    kid = row?.kunjungan_id ?? null;
  }
  if (!kid) return next();
  const k = await _q('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [kid]);
  if (!k) return next();
  await assertAksesKunjungan(req.user, k, { aksi: req.method === 'GET' ? 'BACA' : 'TULIS', req, sumber: `RME ${req.method} ${seg.slice(0, 3).join('/')}` });
  next();
}
