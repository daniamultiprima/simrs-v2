/**
 * IMUNISASI — pencatatan pemberian vaksin di RS & pelaporan ke SATUSEHAT (dibaca ASIK).
 *
 * Alur lapor: ANTRE ──kirim──▶ TERKIRIM
 *                 └─gagal──▶ GAGAL (coba ulang otomatis, backoff) ─▶ TERKIRIM
 *             ANTRE/GAGAL ──▶ DILAPORKAN_MANUAL (diinput di ASIK) · TIDAK_DILAPORKAN (batal)
 * Prasyarat SATUSEHAT (IHS pasien, KFA vaksin, Encounter terkirim) yang belum lengkap
 * TIDAK dihitung sebagai percobaan gagal — baris tetap ANTRE dengan pesan penjelasan,
 * dicoba lagi setelah Encounter terkirim.
 */
import { pool, query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound, AppError } from '../../core/errors.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { likeParam } from '../../core/http.js';
import { fhirRequest, SatusehatError } from '../satusehat/satusehat.client.js';
import { buildImmunization, cekPemberian, prasyaratImunisasi } from './immunization.builder.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';

export const MAKS_PERCOBAAN = 8;
const jeda = (n) => Math.min(10 * 2 ** Math.max(0, n - 1), 720);

const COLS = `i.*, v.kode AS vaksin_kode, v.nama AS vaksin_nama, v.kfa_kode, v.program, p.no_rm, p.nama AS pasien_nama, p.nik,
  p.jenis_kelamin, p.tanggal_lahir, p.ihs_number AS ihs_pasien, k.no_registrasi, ${NAMA_NAKES_SQL('n')} AS nakes_nama, n.ihs_id AS ihs_nakes`;
const FROM = `imunisasi i
  JOIN imunisasi_vaksin v ON v.id = i.vaksin_id
  JOIN pasien p ON p.id = i.pasien_id
  LEFT JOIN kunjungan k ON k.id = i.kunjungan_id
  LEFT JOIN nakes n ON n.id = i.nakes_id`;

export async function get(id) {
  const row = await queryOne(`SELECT ${COLS} FROM ${FROM} WHERE i.id = ?`, [id]);
  if (!row) throw NotFound('Data imunisasi');
  return row;
}

export function riwayatPasien(pasienId) {
  return query(`SELECT ${COLS} FROM ${FROM} WHERE i.pasien_id = ? ORDER BY i.waktu DESC`, [pasienId]);
}

export async function list({ dari, sampai, status, q }) {
  const where = ['i.waktu BETWEEN ? AND ?'];
  const params = [`${dari} 00:00:00`, `${sampai} 23:59:59`];
  if (status) {
    where.push('i.status_lapor IN (?)');
    params.push(String(status).split(','));
  }
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR i.no_batch LIKE ?)');
    const like = likeParam(q);
    params.push(like, like, `${like.slice(1)}`);
  }
  return query(`SELECT ${COLS} FROM ${FROM} WHERE ${where.join(' AND ')} ORDER BY i.waktu DESC LIMIT 500`, params);
}

/** Catat pemberian imunisasi. */
export async function catat(b, user) {
  const id = await transaction(async (conn) => {
    // FOR UPDATE: serialkan pencatatan per pasien agar cek dosis ganda di bawah tidak lolos saat klik ganda.
    const p = await queryOne('SELECT id, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [b.pasien_id], conn);
    if (!p) throw NotFound('Pasien');
    if (p.is_meninggal) throw Conflict('Pasien tercatat meninggal dunia');
    const v = await queryOne('SELECT * FROM imunisasi_vaksin WHERE id = ? AND aktif = 1', [b.vaksin_id], conn);
    if (!v) throw BadRequest('Vaksin tidak ditemukan / tidak aktif');
    if (b.kunjungan_id) {
      const k = await queryOne('SELECT pasien_id, status FROM kunjungan WHERE id = ?', [b.kunjungan_id], conn);
      if (!k || Number(k.pasien_id) !== Number(b.pasien_id)) throw BadRequest('Kunjungan bukan milik pasien tersebut');
      if (k.status === 'BATAL') throw BadRequest('Kunjungan sudah dibatalkan');
    }
    const salah = cekPemberian({ dosisKe: b.dosis_ke, dosisMaks: v.dosis_maks, waktu: b.waktu, kedaluwarsa: b.kedaluwarsa });
    if (salah) throw BadRequest(salah);
    const dup = await queryOne('SELECT id FROM imunisasi WHERE pasien_id = ? AND vaksin_id = ? AND dosis_ke = ? AND batal_at IS NULL', [b.pasien_id, b.vaksin_id, b.dosis_ke], conn);
    if (dup) throw Conflict(`${v.nama} dosis ke-${b.dosis_ke} sudah tercatat untuk pasien ini`);
    const r = await query(
      `INSERT INTO imunisasi (pasien_id, kunjungan_id, vaksin_id, dosis_ke, waktu, no_batch, kedaluwarsa, lokasi_suntik, rute, dosis_ml, nakes_id, kipi, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.pasien_id, b.kunjungan_id ?? null, v.id, b.dosis_ke, b.waktu, b.no_batch, b.kedaluwarsa ?? null, b.lokasi_suntik ?? null, b.rute ?? v.rute, b.dosis_ml ?? v.dosis_ml, b.nakes_id ?? user.nakesId ?? null, b.kipi ?? null, b.catatan ?? null, user.id],
      conn,
    );
    onCommit(conn, () => emitEvent('imunisasi.dicatat', { imunisasiId: r.insertId, pasienId: b.pasien_id }));
    return r.insertId;
  });
  return get(id);
}

export async function batal(id, alasan) {
  const row = await get(id);
  if (row.batal_at) throw Conflict('Sudah dibatalkan');
  if (row.status_lapor === 'TERKIRIM') throw Conflict('Sudah terkirim ke SATUSEHAT — koreksi harus lewat pembaruan resource (hubungi admin SATUSEHAT RS)');
  await query("UPDATE imunisasi SET batal_at = NOW(), alasan_batal = ?, status_lapor = 'TIDAK_DILAPORKAN' WHERE id = ?", [alasan, id]);
  return get(id);
}

export async function tandaiManual(id, catatan) {
  const row = await get(id);
  if (!['ANTRE', 'GAGAL'].includes(row.status_lapor) || row.batal_at) throw Conflict('Status lapor tidak bisa diubah');
  await query("UPDATE imunisasi SET status_lapor = 'DILAPORKAN_MANUAL', pesan = ?, dikirim_at = NOW() WHERE id = ?", [catatan ?? 'Diinput manual di ASIK', id]);
  return get(id);
}

/**
 * Kirim satu baris ke SATUSEHAT. Mengembalikan baris terbaru.
 * @param {{ manual?: boolean, penggunaId?: number }} opt manual=true → galat dilempar ke pengguna
 */
/**
 * Kunci per baris lintas proses/instans (MySQL GET_LOCK): event "imunisasi.dicatat", worker
 * 5 menit, dan tombol "Kirim" bisa berjalan bersamaan → tanpa kunci, Immunization terkirim
 * ganda ke SATUSEHAT. Kunci terlepas otomatis bila koneksi putus.
 */
async function denganKunci(id, manual, fn) {
  const conn = await pool.getConnection();
  const nama = `simrs:imunisasi:${id}`;
  try {
    // Nama kunci berlaku se-server MySQL → sertakan nama database (beberapa DB SIMRS di satu server).
    const [[r]] = await conn.query("SELECT GET_LOCK(CONCAT(DATABASE(), ':', ?), 0) AS dapat", [nama]);
    if (Number(r?.dapat) !== 1) {
      if (manual) throw Conflict('Data ini sedang dikirim ke SATUSEHAT — tunggu sebentar lalu muat ulang');
      return get(id);
    }
    try {
      return await fn();
    } finally {
      await conn.query("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':', ?))", [nama]).catch(() => null);
    }
  } finally {
    conn.release();
  }
}

export function kirim(id, opt = {}) {
  return denganKunci(id, Boolean(opt.manual), () => kirimTerkunci(id, opt));
}

async function kirimTerkunci(id, { manual = false, penggunaId } = {}) {
  const row = await get(id);
  if (row.batal_at || !['ANTRE', 'GAGAL'].includes(row.status_lapor)) {
    if (manual) throw Conflict('Hanya data berstatus Antre/Gagal yang bisa dikirim');
    return row;
  }
  const cfg = await getIntegrasi('SATUSEHAT');
  if (!cfg.aktif) {
    if (manual) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'SATUSEHAT belum aktif — input di ASIK lalu tandai "dilaporkan manual"');
    return row;
  }
  const enc = row.kunjungan_id
    ? await queryOne("SELECT resource_id FROM satusehat_resource WHERE kunjungan_id = ? AND entitas = 'kunjungan' AND resource_type = 'Encounter' LIMIT 1", [row.kunjungan_id])
    : null;
  const loc = row.kunjungan_id ? await queryOne('SELECT sl.location_id FROM kunjungan k JOIN satusehat_location sl ON sl.unit_id = k.unit_id WHERE k.id = ?', [row.kunjungan_id]) : null;
  const data = { ...row, encounter_id: enc?.resource_id ?? null, location_id: loc?.location_id ?? null };
  const kurang = prasyaratImunisasi(data);
  if (kurang.length) {
    await query('UPDATE imunisasi SET pesan = ?, coba_lagi_at = NOW() + INTERVAL 30 MINUTE WHERE id = ?', [`Menunggu: ${kurang.join('; ')}`.slice(0, 500), id]);
    if (manual) throw BadRequest(`Belum bisa dikirim: ${kurang.join('; ')}`);
    return get(id);
  }
  try {
    const resp = await fhirRequest('POST', '/Immunization', buildImmunization(data, { orgId: cfg.konfigurasi.organization_id }), { cfg, penggunaId });
    await query("UPDATE imunisasi SET status_lapor = 'TERKIRIM', ihs_immunization = ?, dikirim_at = NOW(), pesan = NULL, percobaan = percobaan + 1, coba_lagi_at = NULL WHERE id = ?", [
      resp?.id ? String(resp.id).slice(0, 64) : null,
      id,
    ]);
  } catch (err) {
    const n = Number(row.percobaan) + 1;
    // Data ditolak (4xx selain 401/429) tidak akan berhasil bila diulang otomatis → tunggu
    // perbaikan data lalu "Kirim" manual. Gangguan jaringan/5xx/429 → coba ulang dengan jeda.
    const bisaUlang = !(err instanceof SatusehatError) || err.retryable;
    await query("UPDATE imunisasi SET status_lapor = 'GAGAL', pesan = ?, percobaan = ?, coba_lagi_at = IF(? AND ? < ?, NOW() + INTERVAL ? MINUTE, NULL) WHERE id = ?", [
      String(err.message).slice(0, 500),
      n,
      bisaUlang ? 1 : 0,
      n,
      MAKS_PERCOBAAN,
      jeda(n),
      id,
    ]);
    if (manual) return get(id);
  }
  return get(id);
}

export async function runWorkerOnce(limit = 30) {
  const cfg = await getIntegrasi('SATUSEHAT');
  if (!cfg.aktif) return { diproses: 0 };
  const rows = await query(
    `SELECT id FROM imunisasi WHERE batal_at IS NULL AND kunjungan_id IS NOT NULL AND (
        (status_lapor = 'ANTRE' AND (coba_lagi_at IS NULL OR coba_lagi_at <= NOW()))
     OR (status_lapor = 'GAGAL' AND coba_lagi_at IS NOT NULL AND coba_lagi_at <= NOW() AND percobaan < ?)) ORDER BY id LIMIT ?`,
    [MAKS_PERCOBAAN, limit],
  );
  for (const r of rows) await kirim(r.id).catch((err) => console.error('[imunisasi]', err.message));
  return { diproses: rows.length };
}

/** Baris ekspor untuk input manual ASIK (bila SATUSEHAT belum aktif). */
export async function ekspor(dari, sampai) {
  const rows = await query(
    `SELECT ${COLS}, p.alamat, p.nama_ibu FROM ${FROM}
      WHERE i.waktu BETWEEN ? AND ? AND i.batal_at IS NULL ORDER BY i.waktu`,
    [`${dari} 00:00:00`, `${sampai} 23:59:59`],
  );
  return rows.map((r) => ({
    tanggal: String(r.waktu).slice(0, 10),
    nik: r.nik ?? '',
    no_rm: r.no_rm,
    nama: r.pasien_nama,
    jenis_kelamin: r.jenis_kelamin,
    tanggal_lahir: r.tanggal_lahir ? String(r.tanggal_lahir).slice(0, 10) : '',
    nama_ibu: r.nama_ibu ?? '',
    alamat: r.alamat ?? '',
    vaksin: r.vaksin_nama,
    kode_kfa: r.kfa_kode ?? '',
    dosis_ke: r.dosis_ke,
    no_batch: r.no_batch,
    kedaluwarsa: r.kedaluwarsa ? String(r.kedaluwarsa).slice(0, 10) : '',
    pemberi: r.nakes_nama ?? '',
    kipi: r.kipi ?? '',
    status_lapor: r.status_lapor,
  }));
}
