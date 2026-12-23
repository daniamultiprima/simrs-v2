/**
 * PEMBATASAN DEPO FARMASI PER PETUGAS (least privilege).
 *
 * Petugas farmasi = pengguna dengan izin farmasi.telaah / farmasi.serah / farmasi.stok.
 * Depo yang boleh ia buka & olah = unit berjenis FARMASI pada "unit kerja" akunnya
 * (pengguna.unit_ids — mekanisme pembatasan unit yang sama dengan data klinis).
 *
 *   - Izin `farmasi.semua_depo` (mis. Kepala Instalasi Farmasi) atau `akses.semua_unit`
 *     (atau Super Admin "*") → semua depo.
 *   - Bukan petugas farmasi (dokter yang menulis resep, perawat yang melihat status resep)
 *     → tidak dibatasi depo (akses datanya sudah diatur izin & pembatasan unit klinis).
 *   - Petugas farmasi tanpa depo penugasan → mengikuti Konsol Super Admin → Keamanan
 *     `depo_tanpa_penugasan`: TOLAK (bawaan) atau SEMUA (masa transisi).
 *
 * Berlaku untuk worklist & detail resep, telaah/siapkan/serahkan/batal/retur,
 * penjualan bebas, stok (lihat, penerimaan, opname, transfer depo ASAL, pemusnahan),
 * dan Apotek Online. Pilihan depo di frontend memakai GET /farmasi/depo-saya.
 */
import { query, queryOne } from '../../db/pool.js';
import { hasPermission } from '../../config/permissions.js';
import { Forbidden } from '../../core/errors.js';
import { getKebijakan } from '../auth/password-policy.js';

const IZIN_PETUGAS = ['farmasi.telaah', 'farmasi.serah', 'farmasi.stok'];

export const isPetugasFarmasi = (user) => IZIN_PETUGAS.some((c) => hasPermission(user?.izin, c));
export const bebasDepo = (user) => hasPermission(user?.izin, 'farmasi.semua_depo') || hasPermission(user?.izin, 'akses.semua_unit');

// Objek req.user di-cache 30 detik oleh auth.js → memo per objek cukup & otomatis segar.
const memo = new WeakMap();

/**
 * Daftar id depo yang boleh dibuka pengguna.
 * @returns {Promise<number[] | null>} null = semua depo; [] = tidak ada depo.
 */
export async function depoScope(user) {
  if (!user) return [];
  if (bebasDepo(user) || !isPetugasFarmasi(user)) return null;
  const m = memo.get(user);
  if (m && m.exp > Date.now()) return m.val;
  let val = null;
  const ids = (Array.isArray(user.unitIds) ? user.unitIds : []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
  const depo = ids.length ? await query("SELECT id FROM unit WHERE id IN (?) AND jenis = 'FARMASI' AND deleted_at IS NULL", [ids]) : [];
  if (depo.length) val = depo.map((r) => Number(r.id));
  else val = (await getKebijakan()).depo_tanpa_penugasan === 'SEMUA' ? null : [];
  memo.set(user, { val, exp: Date.now() + 15_000 });
  return val;
}

function tolak(scope) {
  return Object.assign(
    Forbidden(
      scope.length
        ? 'Anda tidak ditugaskan di depo farmasi ini'
        : 'Akun Anda belum ditugaskan ke depo farmasi mana pun. Minta Admin mengisi unit kerja (depo) pada akun Anda.',
    ),
    { code: 'BUKAN_DEPO' },
  );
}

/** Lempar 403 bila pengguna tidak boleh membuka/mengolah depo ini. */
export async function assertDepo(user, depoId) {
  const scope = await depoScope(user);
  if (scope === null) return;
  if (!scope.includes(Number(depoId))) throw tolak(scope);
}

/** Lempar 403 bila depo resep ini di luar penugasan pengguna (resep tidak ada → dibiarkan, handler melempar 404). */
export async function assertDepoResep(user, resepId) {
  const scope = await depoScope(user);
  if (scope === null) return;
  const r = await queryOne('SELECT depo_id FROM resep WHERE id = ?', [Number(resepId)]);
  if (r && !scope.includes(Number(r.depo_id))) throw tolak(scope);
}

/** Middleware untuk route ber-:param id resep. */
export const guardDepoResep =
  (param = 'id') =>
  async (req, _res, next) => {
    try {
      await assertDepoResep(req.user, req.params[param]);
      next();
    } catch (err) {
      next(err);
    }
  };

/**
 * Untuk jalur LOGISTIK (gudang/stok unit, GRN, retur pemasok, pemakaian) yang juga bisa menyentuh
 * unit berjenis FARMASI: bila unitnya depo farmasi, berlakukan batas depo penugasan yang sama.
 * Tanpa ini petugas farmasi (izin logistik.lihat/terima/minta) bisa melihat & mengubah stok depo
 * lain lewat menu Logistik. Unit non-farmasi (gudang umum, ruangan) tidak terpengaruh.
 */
export async function assertDepoBilaFarmasi(user, unitId, conn) {
  const scope = await depoScope(user);
  if (scope === null) return;
  const u = await queryOne('SELECT jenis FROM unit WHERE id = ?', [Number(unitId)], conn);
  if (u?.jenis === 'FARMASI' && !scope.includes(Number(unitId))) throw tolak(scope);
}

/** Opsi depo (value/label) yang boleh dipakai pengguna — untuk pemilih depo di frontend. */
export async function depoOptions(user) {
  const scope = await depoScope(user);
  if (scope !== null && !scope.length) return [];
  return query(
    `SELECT id AS value, nama AS label FROM unit
      WHERE jenis = 'FARMASI' AND aktif = 1 AND deleted_at IS NULL ${scope ? 'AND id IN (?)' : ''}
      ORDER BY nama`,
    scope ? [scope] : [],
  );
}
