/**
 * NOTIFIKASI STAF (lonceng topbar) — layanan inti.
 *
 *   await kirimNotifStaf({
 *     jenis: 'RESEP_BARU', judul: 'Resep baru', pesan: 'R-001 · Budi (RM 00012)', tautan: '/farmasi',
 *     tingkat: 'INFO' | 'PENTING' | 'KRITIS',
 *     // sasaran (boleh digabung; hasilnya digabung & tanpa duplikat):
 *     penggunaIds: [12], nakesIds: [3],            // orang tertentu
 *     izin: ['farmasi.telaah'], unitId: 14,         // pemegang izin (opsional dipersempit ke unit kerja)
 *     termasukPengelola: false,                     // true = Super Admin / Admin RS ikut menerima
 *     kecualiPenggunaId: req.user.id,               // pelaku tidak menerima notifikasinya sendiri
 *     kunci: 'resep:55', entitas: 'resep', entitasId: 55,
 *   });
 *
 * Model: satu baris per PENERIMA (notif_staf, migrasi 815) → status dibaca per orang & endpoint
 * cukup "milik sendiri". Realtime: room pribadi `unit:pengguna-<id>` (realtime/socket.js hanya
 * mengizinkan pemiliknya bergabung), event `notif:baru`.
 *
 * Penargetan IZIN sengaja MENGECUALIKAN peran pengelola (izin "*" / ADMIN RS yang mewarisi hampir
 * semua izin) — tanpa ini Super Admin menerima setiap resep, tagihan, dan pasien baru. Alert sistem
 * memakai termasukPengelola: true.
 * Penyempitan UNIT: pengguna yang unit_ids-nya memuat unit tsb; bila tidak ada, pengguna tanpa
 * pembatasan unit (unit_ids NULL) — RS kecil umumnya tidak membatasi unit.
 *
 * Tidak pernah melempar: kegagalan notifikasi tidak boleh menggagalkan pelayanan.
 */
import { query } from '../../db/pool.js';
import { emitTo } from '../../realtime/socket.js';

export const TINGKAT = ['INFO', 'PENTING', 'KRITIS'];
const MAKS_PENERIMA = 300;
const PERAN_PENGELOLA = ['SUPERADMIN', 'ADMIN'];

const potong = (s, n) => (s == null ? null : String(s).slice(0, n));

/** Room realtime pribadi pengguna. */
export const roomPengguna = (id) => `unit:pengguna-${id}`;

/** Normalisasi kolom JSON unit_ids → array angka atau null (semua unit). */
function unitList(v) {
  let x = v;
  if (typeof x === 'string') {
    try {
      x = JSON.parse(x);
    } catch {
      return null;
    }
  }
  return Array.isArray(x) ? x.map(Number).filter(Number.isFinite) : null;
}

/** Pengguna aktif pemegang salah satu izin (izin peran + tambahan − pengurangan). */
async function penerimaIzin(izin, { unitId = null, termasukPengelola = false } = {}) {
  const kode = [...new Set(izin.filter((k) => typeof k === 'string' && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(k)))];
  if (!kode.length) return [];
  const punya = kode.map(() => '((JSON_CONTAINS(r.izin, JSON_QUOTE(?)) OR JSON_CONTAINS(COALESCE(u.izin_tambah, JSON_ARRAY()), JSON_QUOTE(?))) AND NOT JSON_CONTAINS(COALESCE(u.izin_kurang, JSON_ARRAY()), JSON_QUOTE(?)))');
  const params = kode.flatMap((k) => [k, k, k]);
  const pengelola = `(JSON_CONTAINS(r.izin, '"*"') OR r.kode IN (${PERAN_PENGELOLA.map(() => '?').join(',')}))`;
  const rows = await query(
    `SELECT u.id, u.unit_ids, ${pengelola} AS pengelola
       FROM pengguna u JOIN peran r ON r.id = u.peran_id
      WHERE u.aktif = 1 AND u.deleted_at IS NULL
        AND (${punya.join(' OR ')} ${termasukPengelola ? `OR JSON_CONTAINS(r.izin, '"*"')` : ''})
      LIMIT ${MAKS_PENERIMA * 2}`,
    [...PERAN_PENGELOLA, ...params],
  );
  const kandidat = rows.filter((r) => termasukPengelola || !Number(r.pengelola));
  if (!unitId) return kandidat.map((r) => Number(r.id));
  const u = Number(unitId);
  const eksplisit = kandidat.filter((r) => unitList(r.unit_ids)?.includes(u));
  if (eksplisit.length) return eksplisit.map((r) => Number(r.id));
  return kandidat.filter((r) => unitList(r.unit_ids) === null).map((r) => Number(r.id));
}

/** Akun pengguna aktif milik nakes (dokter/perawat). */
async function penggunaDariNakes(nakesIds) {
  const ids = [...new Set(nakesIds.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (!ids.length) return [];
  const rows = await query(`SELECT id FROM pengguna WHERE aktif = 1 AND deleted_at IS NULL AND nakes_id IN (${ids.map(() => '?').join(',')})`, ids);
  return rows.map((r) => Number(r.id));
}

/** Jabarkan sasaran → daftar id pengguna (unik, maks MAKS_PENERIMA). */
export async function resolusiPenerima({ penggunaIds = [], nakesIds = [], izin = [], unitId = null, termasukPengelola = false, kecualiPenggunaId = null } = {}) {
  const semua = new Set(penggunaIds.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0));
  for (const id of await penggunaDariNakes(nakesIds)) semua.add(id);
  if (izin.length) for (const id of await penerimaIzin(izin, { unitId, termasukPengelola })) semua.add(id);
  if (kecualiPenggunaId != null) semua.delete(Number(kecualiPenggunaId));
  return [...semua].slice(0, MAKS_PENERIMA);
}

function labelSasaran({ penggunaIds = [], nakesIds = [], izin = [], unitId = null }) {
  const b = [];
  if (izin.length) b.push(`izin:${izin.join('|')}${unitId ? `@unit:${unitId}` : ''}`);
  if (nakesIds.length) b.push(`nakes:${nakesIds.join(',')}`);
  if (penggunaIds.length) b.push('pengguna');
  return potong(b.join(' ') || null, 120);
}

/**
 * Kirim notifikasi ke staf. Mengembalikan jumlah penerima baru (dedup `kunci` dilewati).
 * @returns {Promise<number>}
 */
export async function kirimNotifStaf(o) {
  try {
    const judul = potong(o?.judul, 150);
    if (!judul || !o?.jenis) return 0;
    const penerima = await resolusiPenerima(o);
    if (!penerima.length) return 0;
    const tingkat = TINGKAT.includes(o.tingkat) ? o.tingkat : 'INFO';
    const tautan = typeof o.tautan === 'string' && /^\/(?![/\\])\S*$/.test(o.tautan) ? potong(o.tautan, 300) : null;
    const baris = {
      jenis: potong(String(o.jenis).toUpperCase(), 40),
      tingkat,
      judul,
      pesan: potong(o.pesan, 500),
      tautan,
      sasaran: labelSasaran(o),
      entitas: potong(o.entitas, 40),
      entitas_id: o.entitasId != null && Number.isSafeInteger(Number(o.entitasId)) ? Number(o.entitasId) : null,
      kunci: potong(o.kunci, 120),
    };
    let n = 0;
    for (const pid of penerima) {
      const r = await query(
        `INSERT IGNORE INTO notif_staf (pengguna_id, jenis, tingkat, judul, pesan, tautan, sasaran, entitas, entitas_id, kunci)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [pid, baris.jenis, baris.tingkat, baris.judul, baris.pesan, baris.tautan, baris.sasaran, baris.entitas, baris.entitas_id, baris.kunci],
      );
      if (!r.affectedRows) continue;
      n += 1;
      emitTo(roomPengguna(pid), 'notif:baru', {
        id: r.insertId, jenis: baris.jenis, tingkat, judul, pesan: baris.pesan, tautan, dibaca_at: null, created_at: new Date().toISOString(),
      });
    }
    return n;
  } catch (err) {
    console.error('[notif-staf] gagal mengirim:', err.message);
    return 0;
  }
}

/** Versi "tembak & lupakan" untuk dipanggil dari alur pelayanan (tanpa await). */
export function kabariStaf(o) {
  void kirimNotifStaf(o);
}

/** Retensi: hapus yang sudah dibaca > 30 hari dan semua yang > 90 hari. */
export async function bersihkanNotifStaf() {
  const a = await query('DELETE FROM notif_staf WHERE dibaca_at IS NOT NULL AND created_at < DATE_SUB(NOW(), INTERVAL 30 DAY) LIMIT 20000');
  const b = await query('DELETE FROM notif_staf WHERE created_at < DATE_SUB(NOW(), INTERVAL 90 DAY) LIMIT 20000');
  return { dihapus: Number(a.affectedRows ?? 0) + Number(b.affectedRows ?? 0) };
}

/**
 * Label pasien untuk isi notifikasi. Pasien RAHASIA tidak disebut namanya (hanya No. RM) —
 * isi notifikasi tampil di lonceng tanpa melewati pemeriksaan akses rekam medis.
 */
export function labelPasien(p) {
  if (!p) return 'Pasien';
  if (Number(p.is_rahasia)) return `Pasien rahasia${p.no_rm ? ` (RM ${p.no_rm})` : ''}`;
  return `${p.pasien_nama ?? p.nama ?? 'Pasien'}${p.no_rm ? ` (RM ${p.no_rm})` : ''}`;
}
