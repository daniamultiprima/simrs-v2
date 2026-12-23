/**
 * TEMPLAT & TEKS CEPAT CPPT (N2-28) — aturan kepemilikan & pemakaian.
 *
 *  - PRIBADI : milik satu pengguna (pemilik_id); hanya pemilik yang melihat, mengubah & memakai.
 *  - UNIT    : milik satu unit; dipakai semua PPA yang bekerja di unit itu atau sedang melayani
 *              kunjungan di unit itu. Disusun oleh pemegang `dokumentasi_cepat.kelola_unit`
 *              (pengguna yang dibatasi unit → hanya unit kerjanya).
 *  - TEMPLAT mengisi S/O/A/P/instruksi; TEKS_CEPAT menyisipkan `isi` ke kolom yang sedang diketik.
 *  - Placeholder hanya dari daftar putih (placeholder.js).
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { formatDateTime } from '../../utils/date.js';
import { PLACEHOLDER, isiPlaceholder, nilaiPlaceholder, placeholderTakDikenal } from './placeholder.js';

export const IZIN_KELOLA_UNIT = 'dokumentasi_cepat.kelola_unit';
export const KOLOM_TEKS = ['subjective', 'objective', 'assessment', 'plan', 'instruksi', 'isi'];
/** Batas jumlah templat aktif per pemilik/unit (cegah penumpukan tak terkendali). */
export const BATAS_PER_PEMILIK = 300;

const unitSaya = (user) => (Array.isArray(user?.unitIds) ? user.unitIds.map(Number) : []);

/** Boleh mengelola templat unit `unitId`? */
export function bolehKelolaUnit(user, unitId) {
  if (!hasPermission(user?.izin, IZIN_KELOLA_UNIT)) return false;
  return !isUnitRestricted(user) || unitSaya(user).includes(Number(unitId));
}

/** Boleh mengubah/menghapus templat ini? */
export function bolehUbah(user, t) {
  if (t.lingkup === 'PRIBADI') return Number(t.pemilik_id) === Number(user.id);
  return bolehKelolaUnit(user, t.unit_id);
}

/** Validasi lintas-kolom isi templat (dipakai POST & PATCH setelah digabung dengan data lama). */
export function validasiIsi(d) {
  const e = {};
  if (d.jenis === 'TEMPLAT') {
    if (!['subjective', 'objective', 'assessment', 'plan', 'instruksi'].some((k) => d[k])) e.subjective = 'Isi minimal salah satu bagian S / O / A / P / instruksi';
  } else {
    if (!d.isi) e.isi = 'Isi teks cepat wajib diisi';
    if (!d.singkatan) e.singkatan = 'Kata kunci wajib diisi untuk teks cepat';
  }
  for (const k of KOLOM_TEKS) {
    const salah = placeholderTakDikenal(d[k]);
    if (salah.length) e[k] = `Placeholder tidak dikenal: ${salah.map((s) => `{{${s}}}`).join(', ')}. Yang tersedia: ${Object.keys(PLACEHOLDER).map((s) => `{{${s}}}`).join(', ')}`;
  }
  if (Object.keys(e).length) throw ValidationError(e);
}

/** Kata kunci teks cepat unik per pemilik/unit (antar templat aktif yang belum dihapus). */
export async function assertSingkatanUnik({ lingkup, pemilik_id, unit_id, singkatan, kecualiId = 0 }, conn) {
  if (!singkatan) return;
  const ada = await queryOne(
    `SELECT id, nama FROM templat_cppt WHERE deleted_at IS NULL AND jenis = 'TEKS_CEPAT' AND singkatan = ? AND lingkup = ?
        AND ${lingkup === 'PRIBADI' ? 'pemilik_id = ?' : 'unit_id = ?'} AND id <> ? LIMIT 1`,
    [singkatan, lingkup, lingkup === 'PRIBADI' ? pemilik_id : unit_id, kecualiId],
    conn,
  );
  if (ada) throw Conflict(`Kata kunci "${singkatan}" sudah dipakai teks cepat "${ada.nama}"`);
}

export async function assertBatas({ lingkup, pemilik_id, unit_id }, conn) {
  const r = await queryOne(
    `SELECT COUNT(*) AS n FROM templat_cppt WHERE deleted_at IS NULL AND lingkup = ? AND ${lingkup === 'PRIBADI' ? 'pemilik_id = ?' : 'unit_id = ?'}`,
    [lingkup, lingkup === 'PRIBADI' ? pemilik_id : unit_id],
    conn,
  );
  if (Number(r.n) >= BATAS_PER_PEMILIK) throw Conflict(`Jumlah templat sudah mencapai batas ${BATAS_PER_PEMILIK}. Hapus templat yang tidak dipakai.`);
}

const SELECT = `
  SELECT t.*, u.nama AS unit_nama, pg.nama AS pemilik_nama
    FROM templat_cppt t LEFT JOIN unit u ON u.id = t.unit_id LEFT JOIN pengguna pg ON pg.id = t.pemilik_id`;

export async function getTemplat(id, conn) {
  const t = await queryOne(`${SELECT} WHERE t.id = ? AND t.deleted_at IS NULL`, [id], conn);
  if (!t) throw NotFound('Templat');
  return t;
}

/** Templat yang terlihat oleh pengguna (pribadi + unit), ditandai boleh_ubah. */
export async function daftarKelola(user, { jenis, lingkup, unit_id, q, aktif } = {}) {
  const where = ['t.deleted_at IS NULL'];
  const params = [];
  const bagian = [];
  if (lingkup !== 'UNIT') {
    bagian.push("(t.lingkup = 'PRIBADI' AND t.pemilik_id = ?)");
    params.push(user.id);
  }
  if (lingkup !== 'PRIBADI') {
    if (isUnitRestricted(user)) {
      const units = unitSaya(user);
      if (units.length) {
        bagian.push("(t.lingkup = 'UNIT' AND t.unit_id IN (?))");
        params.push(units);
      }
    } else {
      bagian.push("t.lingkup = 'UNIT'");
    }
  }
  if (!bagian.length) return [];
  where.push(`(${bagian.join(' OR ')})`);
  if (jenis) {
    where.push('t.jenis = ?');
    params.push(jenis);
  }
  if (unit_id) {
    where.push("t.lingkup = 'UNIT' AND t.unit_id = ?");
    params.push(unit_id);
  }
  if (aktif !== undefined) {
    where.push('t.aktif = ?');
    params.push(aktif ? 1 : 0);
  }
  if (q) {
    where.push('(t.nama LIKE ? OR t.singkatan LIKE ?)');
    const like = `%${String(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    params.push(like, like);
  }
  const rows = await query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY t.lingkup, u.nama, t.jenis, t.nama LIMIT 500`, params);
  return rows.map((t) => ({ ...t, boleh_ubah: bolehUbah(user, t) }));
}

/** Templat aktif yang boleh dipakai pada kunjungan `k` (pribadi + unit kunjungan + unit kerja). */
export async function daftarUntukKunjungan(user, k) {
  const units = [...new Set([Number(k.unit_id), ...unitSaya(user)])];
  const rows = await query(
    `${SELECT} WHERE t.deleted_at IS NULL AND t.aktif = 1
        AND ((t.lingkup = 'PRIBADI' AND t.pemilik_id = ?) OR (t.lingkup = 'UNIT' AND t.unit_id IN (?)))
      ORDER BY t.lingkup = 'PRIBADI' DESC, t.dipakai DESC, t.nama LIMIT 500`,
    [user.id, units],
  );
  return rows;
}

/** Boleh memakai templat ini pada kunjungan `k`? */
export function bolehPakai(user, t, k) {
  if (!t.aktif) return false;
  if (t.lingkup === 'PRIBADI') return Number(t.pemilik_id) === Number(user.id);
  return Number(t.unit_id) === Number(k.unit_id) || unitSaya(user).includes(Number(t.unit_id));
}

/**
 * Terapkan templat ke kunjungan: isi placeholder dari data kunjungan (yang sudah lolos akses).
 * @returns {Promise<{ id:number, jenis:string, nama:string, hasil:Record<string,string|null>, tidak_terisi:string[] }>}
 */
export async function terapkan(user, templatId, k) {
  const t = await getTemplat(templatId);
  if (!bolehPakai(user, t, k)) throw Forbidden(t.aktif ? 'Templat ini bukan milik Anda / unit kunjungan ini' : 'Templat sudah dinonaktifkan');
  const nilai = await nilaiPlaceholder(k);
  const hasil = {};
  const kosong = new Set();
  const kolom = t.jenis === 'TEMPLAT' ? ['subjective', 'objective', 'assessment', 'plan', 'instruksi'] : ['isi'];
  for (const c of kolom) {
    const r = isiPlaceholder(t[c], nilai);
    hasil[c] = r.teks;
    r.tidakTerisi.forEach((x) => kosong.add(x));
  }
  await query('UPDATE templat_cppt SET dipakai = dipakai + 1, terakhir_dipakai_at = ? WHERE id = ?', [formatDateTime(), t.id]);
  return {
    id: t.id,
    jenis: t.jenis,
    nama: t.nama,
    singkatan: t.singkatan,
    hasil,
    tidak_terisi: [...kosong].map((kode) => ({ kode, label: PLACEHOLDER[kode] })),
  };
}
