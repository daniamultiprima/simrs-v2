/**
 * GABUNG DATA PASIEN GANDA — logika bisnis.
 *
 * Prinsip:
 *  1. SATU transaksi: kedua baris pasien dikunci (urut id → bebas deadlock), semua
 *     referensi dipindah dari pasien duplikat ke pasien yang dipertahankan, lalu
 *     duplikat di-soft-delete dengan `digabung_ke_id`. Gagal di tengah → rollback total.
 *  2. Referensi ditemukan OTOMATIS dari information_schema (semua FK ke `pasien` +
 *     semua kolom `pasien_id`) ditambah referensi polimorfik (lampiran, SATUSEHAT,
 *     koreksi data) → modul baru yang menambah tabel ber-pasien_id ikut terpindah
 *     tanpa mengubah kode ini.
 *  3. Baris yang bentrok dengan UNIQUE KEY (mis. peserta kontrak yang sama, status
 *     arsip) dipertahankan milik pasien tetap; anak-anaknya diarahkan ulang ke baris
 *     pasien tetap lalu baris duplikat dihapus — isinya disimpan utuh di log.
 *     Volume berkas RM fisik dinomori ulang (bukan dihapus).
 *  4. Log penggabungan append-only (snapshot kedua data sebelum & hasil sesudah).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { perbaruiRingkasan, sinkronTeks } from '../alergi/alergi.service.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { audit } from '../../core/audit.js';
import { pageMeta } from '../../core/http.js';
import { hitungUmur, formatDate } from '../../utils/date.js';
import { skorPasangan, SKOR_MINIMAL } from './gabung.similar.js';

// ---------------------------------------------------------------------------
// Field yang bisa dipilih sumbernya (TETAP = pasien dipertahankan, GABUNG = duplikat)
// ---------------------------------------------------------------------------
export const GRUP_FIELD = {
  nik: { label: 'NIK', kolom: ['nik'] },
  identitas_lain: { label: 'Paspor / KITAS', kolom: ['jenis_identitas_lain', 'no_identitas_lain'] },
  no_bpjs: { label: 'No. BPJS', kolom: ['no_bpjs'] },
  nama: { label: 'Nama', kolom: ['nama'] },
  jenis_kelamin: { label: 'Jenis kelamin', kolom: ['jenis_kelamin'] },
  tempat_lahir: { label: 'Tempat lahir', kolom: ['tempat_lahir'] },
  tanggal_lahir: { label: 'Tanggal lahir', kolom: ['tanggal_lahir'] },
  golongan_darah: { label: 'Golongan darah', kolom: ['golongan_darah', 'rhesus'] },
  agama: { label: 'Agama', kolom: ['agama'] },
  pendidikan: { label: 'Pendidikan', kolom: ['pendidikan'] },
  pekerjaan: { label: 'Pekerjaan', kolom: ['pekerjaan'] },
  status_kawin: { label: 'Status kawin', kolom: ['status_kawin'] },
  suku: { label: 'Suku', kolom: ['suku'] },
  bahasa: { label: 'Bahasa', kolom: ['bahasa', 'bahasa_kode'] },
  kewarganegaraan: { label: 'Kewarganegaraan', kolom: ['kewarganegaraan', 'kewarganegaraan_kode'] },
  nama_ibu: { label: 'Nama ibu kandung', kolom: ['nama_ibu'] },
  no_hp: { label: 'No. HP', kolom: ['no_hp'] },
  telepon_rumah: { label: 'Telepon rumah', kolom: ['telepon_rumah'] },
  email: { label: 'Email', kolom: ['email'] },
  alamat: { label: 'Alamat identitas', kolom: ['alamat', 'rt', 'rw', 'kelurahan_kode', 'kode_pos'] },
  domisili: { label: 'Alamat domisili', kolom: ['domisili_sama', 'alamat_domisili', 'rt_domisili', 'rw_domisili', 'kelurahan_domisili_kode', 'kode_pos_domisili'] },
  penjamin_id: { label: 'Penjamin default', kolom: ['penjamin_id'] },
  meninggal: { label: 'Status meninggal', kolom: ['is_meninggal', 'tanggal_meninggal'] },
};

/** Tabel ber-pasien_id yang TIDAK dipindah (log akses / log penggabungan bersifat jejak sejarah). */
const TABEL_DIKECUALIKAN = new Set(['pasien', 'akses_rm_log', 'audit_log', 'pasien_gabung_log', 'pasien_bukan_ganda']);

/** Referensi polimorfik (entitas + entitas_id). */
const POLIMORFIK = [
  { tabel: 'lampiran', kolom: 'entitas_id', where: "entitas = 'pasien'" },
  { tabel: 'koreksi_data', kolom: 'entitas_id', where: "entitas = 'pasien'" },
  { tabel: 'satusehat_resource', kolom: 'entitas_id', where: "entitas IN ('pasien', 'pasien_alergi')" },
];

const kosong = (v) => v === null || v === undefined || String(v).trim() === '';
const ident = (s) => {
  if (!/^[A-Za-z0-9_]+$/.test(s)) throw new Error(`Nama objek database tidak valid: ${s}`);
  return `\`${s}\``;
};

// ---------------------------------------------------------------------------
// KANDIDAT DUPLIKAT
// ---------------------------------------------------------------------------
const KOLOM_RINGKAS = `p.id, p.no_rm, p.nik, p.no_bpjs, p.no_identitas_lain, p.ihs_number, p.nama, p.jenis_kelamin, p.tanggal_lahir,
  p.tempat_lahir, p.nama_ibu, p.no_hp, p.alamat, p.is_rahasia, p.is_meninggal, p.created_at,
  (SELECT COUNT(*) FROM kunjungan k WHERE k.pasien_id = p.id) AS jumlah_kunjungan,
  (SELECT MAX(k.waktu_daftar) FROM kunjungan k WHERE k.pasien_id = p.id) AS kunjungan_terakhir`;

const ringkas = (p) => ({ ...p, umur: p.tanggal_lahir ? hitungUmur(p.tanggal_lahir) : null });

async function pasanganDiabaikan(ids) {
  if (!ids.length) return new Set();
  const rows = await query('SELECT pasien_a_id, pasien_b_id FROM pasien_bukan_ganda WHERE pasien_a_id IN (?) OR pasien_b_id IN (?)', [ids, ids]);
  return new Set(rows.map((r) => `${r.pasien_a_id}-${r.pasien_b_id}`));
}

/**
 * Cari pasangan kandidat pasien ganda.
 * @param {{ pasien_id?: number, q?: string, skor_min?: number, page?: number, limit?: number }} opt
 */
export async function kandidat({ pasien_id: pasienId, q, skor_min: skorMin = SKOR_MINIMAL, page = 1, limit = 20 } = {}) {
  /** @type {Map<string, {a:any,b:any}>} */
  const pasangan = new Map();
  const tambah = (rows) => {
    for (const r of rows) {
      const [x, y] = r.a_id < r.b_id ? [r.a_id, r.b_id] : [r.b_id, r.a_id];
      pasangan.set(`${x}-${y}`, { a: x, b: y });
    }
  };
  const aktif = 'deleted_at IS NULL';

  if (pasienId) {
    // Mode satu pasien (tombol "Cari data ganda" di halaman detail pasien).
    const p = await queryOne(`SELECT id, nik, no_bpjs, no_identitas_lain, nama, tanggal_lahir, no_hp FROM pasien WHERE id = ? AND ${aktif}`, [pasienId]);
    if (!p) throw NotFound('Pasien');
    const rows = await query(
      `SELECT ? AS a_id, b.id AS b_id FROM pasien b
        WHERE b.${aktif} AND b.id <> ?
          AND ( (b.nik IS NOT NULL AND b.nik = ?) OR (b.no_bpjs IS NOT NULL AND b.no_bpjs = ?)
             OR (b.no_identitas_lain IS NOT NULL AND b.no_identitas_lain = ?)
             OR b.tanggal_lahir = ?
             OR SOUNDEX(b.nama) = SOUNDEX(?) )
        LIMIT 500`,
      [p.id, p.id, p.nik ?? '', p.no_bpjs ?? '', p.no_identitas_lain ?? '', p.tanggal_lahir, p.nama],
    );
    tambah(rows);
  } else {
    // Mode pindai seluruh MPI: blok berdasarkan identitas sama ATAU (tgl lahir sama + awal nama mirip).
    const filterQ = q ? 'AND (a.nama LIKE ? OR b.nama LIKE ? OR a.no_rm = ? OR b.no_rm = ?)' : '';
    const pq = q ? [`%${q.toUpperCase()}%`, `%${q.toUpperCase()}%`, q, q] : [];
    const [r1, r2, r3] = await Promise.all([
      query(
        `SELECT a.id AS a_id, b.id AS b_id FROM pasien a JOIN pasien b ON b.no_bpjs = a.no_bpjs AND b.id > a.id AND b.${aktif}
          WHERE a.${aktif} AND a.no_bpjs IS NOT NULL AND a.no_bpjs <> '' ${filterQ} LIMIT 1000`,
        pq,
      ),
      query(
        `SELECT a.id AS a_id, b.id AS b_id FROM pasien a JOIN pasien b ON b.no_identitas_lain = a.no_identitas_lain AND b.id > a.id AND b.${aktif}
          WHERE a.${aktif} AND a.no_identitas_lain IS NOT NULL AND a.no_identitas_lain <> '' ${filterQ} LIMIT 1000`,
        pq,
      ),
      query(
        `SELECT a.id AS a_id, b.id AS b_id FROM pasien a
           JOIN pasien b ON b.tanggal_lahir = a.tanggal_lahir AND b.id > a.id AND b.${aktif}
                        AND (SOUNDEX(SUBSTRING_INDEX(b.nama, ' ', 1)) = SOUNDEX(SUBSTRING_INDEX(a.nama, ' ', 1))
                             OR LEFT(b.nama, 3) = LEFT(a.nama, 3) OR SOUNDEX(b.nama) = SOUNDEX(a.nama))
          WHERE a.${aktif} AND a.tanggal_lahir IS NOT NULL ${filterQ} LIMIT 3000`,
        pq,
      ),
    ]);
    tambah(r1);
    tambah(r2);
    tambah(r3);
  }

  const ids = [...new Set([...pasangan.values()].flatMap((x) => [x.a, x.b]))];
  if (!ids.length) return { rows: [], meta: pageMeta({ page: Math.max(1, Number(page) || 1), limit: Math.min(100, Math.max(1, Number(limit) || 20)) }, 0) };
  const pasien = new Map((await query(`SELECT ${KOLOM_RINGKAS} FROM pasien p WHERE p.id IN (?)`, [ids])).map((p) => [p.id, ringkas(p)]));
  const abaikan = await pasanganDiabaikan(ids);
  const hasil = [];
  for (const [key, { a, b }] of pasangan) {
    if (abaikan.has(key)) continue;
    const pa = pasien.get(a);
    const pb = pasien.get(b);
    if (!pa || !pb) continue;
    const s = skorPasangan(pa, pb);
    if (s.skor < skorMin) continue;
    // Saran: pertahankan pasien yang kunjungannya lebih banyak (lalu yang lebih lama terdaftar).
    const tetapA = Number(pa.jumlah_kunjungan) > Number(pb.jumlah_kunjungan) || (Number(pa.jumlah_kunjungan) === Number(pb.jumlah_kunjungan) && pa.id < pb.id);
    hasil.push({ kunci: key, skor: s.skor, alasan: s.alasan, kemiripan_nama: s.kemiripan_nama, saran_tetap_id: tetapA ? pa.id : pb.id, a: pa, b: pb });
  }
  hasil.sort((x, y) => y.skor - x.skor || x.a.id - y.a.id);
  const total = hasil.length;
  const lim = Math.min(100, Math.max(1, Number(limit) || 20));
  const pg = Math.max(1, Number(page) || 1);
  return { rows: hasil.slice((pg - 1) * lim, pg * lim), meta: pageMeta({ page: pg, limit: lim }, total) };
}

export async function tandaiBukanGanda(aId, bId, alasan, userId) {
  if (Number(aId) === Number(bId)) throw BadRequest('Pilih dua pasien yang berbeda');
  const [x, y] = Number(aId) < Number(bId) ? [aId, bId] : [bId, aId];
  const n = await queryOne('SELECT COUNT(*) AS n FROM pasien WHERE id IN (?, ?)', [x, y]);
  if (Number(n.n) !== 2) throw NotFound('Pasien');
  await query('INSERT IGNORE INTO pasien_bukan_ganda (pasien_a_id, pasien_b_id, alasan, created_by) VALUES (?, ?, ?, ?)', [x, y, alasan ?? null, userId]);
}

// ---------------------------------------------------------------------------
// PENEMUAN REFERENSI (information_schema)
// ---------------------------------------------------------------------------

// Metadata skema berubah hanya saat migrasi → di-cache singkat (information_schema relatif lambat).
const CACHE_MS = 5 * 60_000;
const cacheMeta = new Map();
async function denganCache(kunci, fn) {
  const c = cacheMeta.get(kunci);
  if (c && Date.now() - c.t < CACHE_MS) return c.v;
  const v = await fn();
  cacheMeta.set(kunci, { t: Date.now(), v });
  return v;
}

/** Semua (tabel, kolom) yang menunjuk ke pasien.id. */
export async function referensiPasien(conn) {
  return denganCache('referensi', () => cariReferensiPasien(conn));
}

async function cariReferensiPasien(conn) {
  const rows = await query(
    `SELECT DISTINCT c.TABLE_NAME AS tabel, c.COLUMN_NAME AS kolom
       FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME AND t.TABLE_TYPE = 'BASE TABLE'
      WHERE c.TABLE_SCHEMA = DATABASE() AND c.COLUMN_NAME = 'pasien_id'
     UNION
     SELECT DISTINCT k.TABLE_NAME, k.COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE k
      WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME = 'pasien' AND k.REFERENCED_COLUMN_NAME = 'id'
     ORDER BY 1, 2`,
    [],
    conn,
  );
  const list = rows.map((r) => ({ tabel: r.tabel ?? r.TABLE_NAME, kolom: r.kolom ?? r.COLUMN_NAME })).filter((r) => !TABEL_DIKECUALIKAN.has(r.tabel));
  for (const p of POLIMORFIK) {
    const ada = await queryOne('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [p.tabel], conn);
    if (Number(ada.n)) list.push(p);
  }
  return list;
}

/** Indeks UNIQUE (termasuk PRIMARY) suatu tabel → { nama: [kolom...] }. */
async function indeksUnik(conn, tabel) {
  return denganCache(`unik:${tabel}`, () => cariIndeksUnik(conn, tabel));
}

async function cariIndeksUnik(conn, tabel) {
  const rows = await query(
    `SELECT INDEX_NAME AS nama, COLUMN_NAME AS kolom FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND NON_UNIQUE = 0 ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
    [tabel],
    conn,
  );
  const out = {};
  for (const r of rows) (out[r.nama ?? r.INDEX_NAME] ??= []).push(r.kolom ?? r.COLUMN_NAME);
  return out;
}

/** FK yang menunjuk ke tabel.kolom (anak). */
async function anakDari(conn, tabel, kolom) {
  return denganCache(`anak:${tabel}.${kolom}`, () => cariAnak(conn, tabel, kolom));
}

async function cariAnak(conn, tabel, kolom) {
  const rows = await query(
    `SELECT TABLE_NAME AS tabel, COLUMN_NAME AS kolom FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = ? AND REFERENCED_COLUMN_NAME = ?`,
    [tabel, kolom],
    conn,
  );
  return rows.map((r) => ({ tabel: r.tabel ?? r.TABLE_NAME, kolom: r.kolom ?? r.COLUMN_NAME }));
}

/** Hitung referensi per tabel untuk satu pasien (pratinjau). */
export async function hitungReferensi(pasienId, conn) {
  const refs = await referensiPasien(conn);
  const out = [];
  for (const r of refs) {
    const row = await queryOne(`SELECT COUNT(*) AS n FROM ${ident(r.tabel)} WHERE ${ident(r.kolom)} = ?${r.where ? ` AND ${r.where}` : ''}`, [pasienId], conn);
    if (Number(row.n)) out.push({ tabel: r.tabel, kolom: r.kolom, jumlah: Number(row.n) });
  }
  return out;
}

/**
 * Pindahkan semua baris tabel.kolom = dariId → keId. Menangani bentrok UNIQUE KEY.
 * @returns {Promise<{ dipindah:number, bentrok:any[] }>}
 */
async function pindahkanTabel(conn, ref, dariId, keId) {
  const T = ident(ref.tabel);
  const C = ident(ref.kolom);
  const extra = ref.where ? ` AND ${ref.where}` : '';
  const unik = Object.entries(await indeksUnik(conn, ref.tabel)).filter(([, cols]) => cols.includes(ref.kolom));
  if (!unik.length) {
    const r = await query(`UPDATE ${T} SET ${C} = ? WHERE ${C} = ?${extra}`, [keId, dariId], conn);
    return { dipindah: r.affectedRows, bentrok: [] };
  }
  const pkCols = (await indeksUnik(conn, ref.tabel)).PRIMARY ?? [];
  const rows = await query(`SELECT * FROM ${T} WHERE ${C} = ?${extra} FOR UPDATE`, [dariId], conn);
  let dipindah = 0;
  const bentrok = [];
  const wherePk = (row) => ({ sql: pkCols.map((c) => `${ident(c)} <=> ?`).join(' AND '), params: pkCols.map((c) => row[c]) });
  for (const row of rows) {
    // Cari baris milik pasien tujuan yang bentrok untuk salah satu indeks unik.
    let lawan = null;
    for (const [, cols] of unik) {
      const lain = cols.filter((c) => c !== ref.kolom);
      // Indeks UNIQUE MySQL membolehkan banyak NULL → baris dengan kolom NULL tidak mungkin bentrok.
      if (lain.some((c) => row[c] === null || row[c] === undefined)) continue;
      const sql = `SELECT * FROM ${T} WHERE ${C} = ?${lain.map((c) => ` AND ${ident(c)} <=> ?`).join('')}${extra} LIMIT 1 FOR UPDATE`;
      lawan = await queryOne(sql, [keId, ...lain.map((c) => row[c])], conn);
      if (lawan) break;
    }
    const pk = wherePk(row);
    if (!lawan) {
      await query(`UPDATE ${T} SET ${C} = ? WHERE ${pk.sql}`, [keId, ...pk.params], conn);
      dipindah++;
      continue;
    }
    // Berkas RM fisik: volume duplikat dinomori ulang di belakang volume pasien tetap.
    if (ref.tabel === 'rm_berkas' && 'volume' in row) {
      const mx = await queryOne('SELECT COALESCE(MAX(volume), 0) AS v FROM rm_berkas WHERE pasien_id = ?', [keId], conn);
      await query(`UPDATE ${T} SET ${C} = ?, volume = ? WHERE ${pk.sql}`, [keId, Number(mx.v) + 1, ...pk.params], conn);
      dipindah++;
      bentrok.push({ tabel: ref.tabel, aksi: 'DINOMORI_ULANG', data: row, volume_baru: Number(mx.v) + 1 });
      continue;
    }
    // Bentrok lain: baris pasien tetap yang dipakai; anak-anak baris duplikat diarahkan ke sana.
    if (pkCols.length === 1 && pkCols[0] !== ref.kolom) {
      for (const anak of await anakDari(conn, ref.tabel, pkCols[0])) {
        await query(`UPDATE ${ident(anak.tabel)} SET ${ident(anak.kolom)} = ? WHERE ${ident(anak.kolom)} = ?`, [lawan[pkCols[0]], row[pkCols[0]]], conn);
      }
    }
    await query(`DELETE FROM ${T} WHERE ${pk.sql}`, pk.params, conn);
    bentrok.push({ tabel: ref.tabel, aksi: 'DIHAPUS_DIGANTIKAN', data: row, digantikan_oleh: pkCols.length ? Object.fromEntries(pkCols.map((c) => [c, lawan[c]])) : null });
  }
  return { dipindah, bentrok };
}

// ---------------------------------------------------------------------------
// BANDINGKAN
// ---------------------------------------------------------------------------
async function ambilPasien(id, conn, kunci = false) {
  const p = await queryOne(`SELECT * FROM pasien WHERE id = ?${kunci ? ' FOR UPDATE' : ''}`, [id], conn);
  if (!p) throw NotFound(`Pasien #${id}`);
  return p;
}

async function kunjunganAktif(pasienId, conn) {
  return query(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, u.nama AS unit_nama FROM kunjungan k JOIN unit u ON u.id = k.unit_id
      WHERE k.pasien_id = ? AND k.status NOT IN ('SELESAI','BATAL') ORDER BY k.waktu_daftar DESC`,
    [pasienId],
    conn,
  );
}

/**
 * Peringatan penggabungan. `wajib` = harus dikonfirmasi petugas (kode dikirim di `konfirmasi`).
 * `blokir` = penggabungan ditolak.
 */
export function susunPeringatan(a, b, { aktifA = [], aktifB = [] } = {}) {
  const out = [];
  if (aktifA.length && aktifB.length) {
    out.push({ kode: 'KUNJUNGAN_AKTIF', blokir: true, pesan: `Kedua pasien sedang memiliki kunjungan aktif (${aktifA[0].no_registrasi} & ${aktifB[0].no_registrasi}). Selesaikan/batalkan salah satu kunjungan terlebih dahulu.` });
  }
  if (Boolean(a.is_rahasia) !== Boolean(b.is_rahasia)) {
    out.push({ kode: 'RAHASIA', wajib: true, pesan: 'Salah satu pasien ditandai RAHASIA. Data gabungan akan menjadi RAHASIA (akses dibatasi).' });
  }
  if (a.ihs_number && b.ihs_number && a.ihs_number !== b.ihs_number) {
    out.push({ kode: 'IHS_BERBEDA', wajib: true, pesan: `IHS Number SATUSEHAT berbeda (${a.ihs_number} vs ${b.ihs_number}). IHS pasien yang dipertahankan dipakai; laporkan IHS ganda ke SATUSEHAT/Dukcapil.` });
  }
  if (a.nik && b.nik && a.nik !== b.nik) {
    out.push({ kode: 'NIK_BERBEDA', wajib: true, pesan: 'NIK kedua pasien berbeda — pastikan benar orang yang sama (bukan anggota keluarga).' });
  }
  if (Boolean(a.is_meninggal) !== Boolean(b.is_meninggal)) {
    out.push({ kode: 'MENINGGAL', wajib: true, pesan: 'Salah satu pasien tercatat MENINGGAL. Periksa kembali sebelum menggabungkan.' });
  }
  if (a.jenis_kelamin !== b.jenis_kelamin) out.push({ kode: 'JK_BERBEDA', pesan: 'Jenis kelamin berbeda.' });
  if (String(a.tanggal_lahir ?? '') !== String(b.tanggal_lahir ?? '')) out.push({ kode: 'TGL_LAHIR_BERBEDA', pesan: 'Tanggal lahir berbeda.' });
  if (a.no_bpjs && b.no_bpjs && a.no_bpjs !== b.no_bpjs) out.push({ kode: 'BPJS_BERBEDA', pesan: 'No. BPJS berbeda.' });
  return out;
}

/** Pilihan bawaan: nilai pasien tetap, kecuali kosong & duplikat berisi. */
export function pilihanBawaan(tetap, gabung) {
  const out = {};
  for (const [grup, { kolom }] of Object.entries(GRUP_FIELD)) {
    if (grup === 'meninggal') {
      out[grup] = !tetap.is_meninggal && gabung.is_meninggal ? 'GABUNG' : 'TETAP';
      continue;
    }
    const kosongTetap = kolom.every((c) => kosong(tetap[c]) || (c === 'golongan_darah' && tetap[c] === '-'));
    const isiGabung = kolom.some((c) => !kosong(gabung[c]) && !(c === 'golongan_darah' && gabung[c] === '-'));
    out[grup] = kosongTetap && isiGabung ? 'GABUNG' : 'TETAP';
  }
  out.alergi = !kosong(tetap.alergi) && !kosong(gabung.alergi) && tetap.alergi.trim().toUpperCase() !== gabung.alergi.trim().toUpperCase() ? 'KEDUANYA' : kosong(tetap.alergi) && !kosong(gabung.alergi) ? 'GABUNG' : 'TETAP';
  return out;
}

export async function banding(aId, bId, user) {
  if (Number(aId) === Number(bId)) throw BadRequest('Pilih dua pasien yang berbeda');
  const [a, b] = await Promise.all([ambilPasien(aId), ambilPasien(bId)]);
  for (const p of [a, b]) {
    if (p.deleted_at) throw Conflict(`Pasien No. RM ${p.no_rm} sudah dihapus${p.digabung_ke_id ? ' / digabung' : ''}`);
  }
  const [kontakA, kontakB, refA, refB, aktifA, aktifB] = await Promise.all([
    query('SELECT nama, hubungan, nik, no_hp, alamat, is_penanggung FROM pasien_kontak WHERE pasien_id = ? ORDER BY id', [a.id]),
    query('SELECT nama, hubungan, nik, no_hp, alamat, is_penanggung FROM pasien_kontak WHERE pasien_id = ? ORDER BY id', [b.id]),
    hitungReferensi(a.id),
    hitungReferensi(b.id),
    kunjunganAktif(a.id),
    kunjunganAktif(b.id),
  ]);
  const peringatan = susunPeringatan(a, b, { aktifA, aktifB });
  const s = skorPasangan(a, b);
  void user;
  return {
    a: { ...ringkas(a), jumlah_kunjungan: refA.find((r) => r.tabel === 'kunjungan')?.jumlah ?? 0, kontak: kontakA, referensi: refA, kunjungan_aktif: aktifA },
    b: { ...ringkas(b), jumlah_kunjungan: refB.find((r) => r.tabel === 'kunjungan')?.jumlah ?? 0, kontak: kontakB, referensi: refB, kunjungan_aktif: aktifB },
    grup_field: Object.entries(GRUP_FIELD).map(([kode, g]) => ({ kode, label: g.label, kolom: g.kolom })),
    pilihan_bawaan_a_tetap: pilihanBawaan(a, b),
    pilihan_bawaan_b_tetap: pilihanBawaan(b, a),
    peringatan,
    skor: s.skor,
    alasan: s.alasan,
  };
}

// ---------------------------------------------------------------------------
// GABUNG
// ---------------------------------------------------------------------------
/**
 * @param {{ pasien_tetap_id:number, pasien_gabung_id:number, pilihan?:Record<string,string>, alasan:string, konfirmasi?:string[] }} b
 * @param {import('express').Request} req
 */
export async function gabung(b, req) {
  const tetapId = Number(b.pasien_tetap_id);
  const gabungId = Number(b.pasien_gabung_id);
  if (tetapId === gabungId) throw BadRequest('Pasien dipertahankan & pasien digabung harus berbeda');
  const konfirmasi = new Set(b.konfirmasi ?? []);

  return transaction(async (conn) => {
    // Kunci berurutan (id kecil dulu) agar dua penggabungan bersamaan tidak deadlock.
    const [x, y] = tetapId < gabungId ? [tetapId, gabungId] : [gabungId, tetapId];
    const px = await ambilPasien(x, conn, true);
    const py = await ambilPasien(y, conn, true);
    const tetap = px.id === tetapId ? px : py;
    const dup = px.id === gabungId ? px : py;
    for (const p of [tetap, dup]) {
      if (p.deleted_at) throw Conflict(`Pasien No. RM ${p.no_rm} sudah dihapus${p.digabung_ke_id ? ' / sudah digabung' : ''}`);
    }

    const [aktifT, aktifD] = await Promise.all([kunjunganAktif(tetap.id, conn), kunjunganAktif(dup.id, conn)]);
    const peringatan = susunPeringatan(tetap, dup, { aktifA: aktifT, aktifB: aktifD });
    const blokir = peringatan.find((p) => p.blokir);
    if (blokir) throw new AppError(409, 'GABUNG_DITOLAK', blokir.pesan, { peringatan });
    const belum = peringatan.filter((p) => p.wajib && !konfirmasi.has(p.kode));
    if (belum.length) {
      throw new AppError(409, 'PERLU_KONFIRMASI', `Konfirmasi diperlukan: ${belum.map((p) => p.pesan).join(' ')}`, { peringatan: belum });
    }

    const [kontakT, kontakD] = await Promise.all([
      query('SELECT * FROM pasien_kontak WHERE pasien_id = ? ORDER BY id', [tetap.id], conn),
      query('SELECT * FROM pasien_kontak WHERE pasien_id = ? ORDER BY id', [dup.id], conn),
    ]);
    const snapshotTetap = { ...tetap, kontak: kontakT };
    const snapshotGabung = { ...dup, kontak: kontakD };

    // ---- Nilai akhir pasien tetap -------------------------------------------
    const pilihan = { ...pilihanBawaan(tetap, dup), ...(b.pilihan ?? {}) };
    const set = {};
    for (const [grup, { kolom }] of Object.entries(GRUP_FIELD)) {
      const sumber = pilihan[grup];
      if (!['TETAP', 'GABUNG'].includes(sumber)) throw BadRequest(`Pilihan untuk ${GRUP_FIELD[grup].label} tidak valid`);
      if (sumber === 'GABUNG') for (const c of kolom) set[c] = dup[c];
    }
    if (!['TETAP', 'GABUNG', 'KEDUANYA'].includes(pilihan.alergi)) throw BadRequest('Pilihan alergi tidak valid');
    if (pilihan.alergi === 'GABUNG') set.alergi = dup.alergi;
    if (pilihan.alergi === 'KEDUANYA') set.alergi = [tetap.alergi, dup.alergi].filter((v) => !kosong(v)).join('; ').slice(0, 255) || null;
    // IHS Number: milik pasien tetap dipertahankan; hanya diisi dari duplikat bila kosong.
    if (kosong(tetap.ihs_number) && !kosong(dup.ihs_number)) set.ihs_number = dup.ihs_number;
    // Rahasia: data gabungan rahasia bila salah satunya rahasia (paling ketat).
    if (dup.is_rahasia && !tetap.is_rahasia) {
      set.is_rahasia = 1;
      set.alasan_rahasia = dup.alasan_rahasia ?? null;
    }
    const catatanGabung = `Digabung dari No. RM ${dup.no_rm} (${formatDate()})`; // tanggal WIB, bukan UTC
    set.catatan = [tetap.catatan, dup.catatan ? `[RM ${dup.no_rm}] ${dup.catatan}` : null, catatanGabung].filter(Boolean).join(' | ').slice(-2000);

    // Keunikan NIK / No. BPJS terhadap pasien LAIN (selain kedua pasien ini).
    const nikAkhir = 'nik' in set ? set.nik : tetap.nik;
    if (nikAkhir) {
      const lain = await queryOne('SELECT no_rm FROM pasien WHERE nik = ? AND id NOT IN (?, ?)', [nikAkhir, tetap.id, dup.id], conn);
      if (lain) throw Conflict(`NIK sudah dipakai pasien lain (No. RM ${lain.no_rm})`);
    }

    // NIK berindeks UNIQUE → kosongkan NIK duplikat lebih dulu sebelum dipindah ke pasien tetap.
    await query('UPDATE pasien SET nik = NULL WHERE id = ?', [dup.id], conn);
    const kolomSet = Object.keys(set);
    await query(`UPDATE pasien SET ${kolomSet.map((c) => `${ident(c)} = ?`).join(', ')} WHERE id = ?`, [...kolomSet.map((c) => set[c]), tetap.id], conn);

    // ---- Pindahkan semua referensi -------------------------------------------
    const pemindahan = { tabel: {}, bentrok: [] };
    try {
      for (const ref of await referensiPasien(conn)) {
        const r = await pindahkanTabel(conn, ref, dup.id, tetap.id);
        if (r.dipindah || r.bentrok.length) pemindahan.tabel[`${ref.tabel}.${ref.kolom}`] = r.dipindah;
        pemindahan.bentrok.push(...r.bentrok);
      }
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw Conflict(`Data bentrok saat memindahkan referensi (${err.sqlMessage}). Selesaikan data ganda tersebut secara manual lebih dulu.`);
      throw err;
    }
    // Alergi terstruktur (pasien_alergi) ikut dipindah di atas → ringkasan pasien.alergi = GABUNGAN semua
    // alergi kedua rekam medis (keselamatan: alergi tidak boleh hilang karena pilihan field).
    // Data lama (impor/ETL/SQL langsung) bisa punya teks pasien.alergi TANPA baris terstruktur — teks kedua
    // rekam medis dimasukkan dulu sebagai baris (hanya menambah zat yang belum ada) agar tidak terhapus
    // oleh perbaruiRingkasan. Ringkasan terpotong (diakhiri "…") dilewati: nama zatnya sudah berupa baris.
    for (const teks of [tetap.alergi, dup.alergi]) {
      if (!kosong(teks) && !String(teks).trim().endsWith('…')) await sinkronTeks(conn, tetap.id, teks, { userId: req.user.id, sumber: 'REKAM_MEDIS' });
    }
    await perbaruiRingkasan(conn, tetap.id);
    // Rantai penggabungan sebelumnya (pasien lain yang dulu digabung ke duplikat) ikut diarahkan.
    await query('UPDATE pasien SET digabung_ke_id = ? WHERE digabung_ke_id = ?', [tetap.id, dup.id], conn);

    // ---- Nonaktifkan duplikat ---------------------------------------------------
    await query(
      `UPDATE pasien SET deleted_at = NOW(), digabung_ke_id = ?, digabung_at = NOW(),
              catatan = CONCAT_WS(' | ', catatan, ?) WHERE id = ?`,
      [tetap.id, `Digabung ke No. RM ${tetap.no_rm}${dup.nik ? ` (NIK lama ${dup.nik})` : ''}`.slice(0, 255), dup.id],
      conn,
    );

    const hasil = await queryOne('SELECT * FROM pasien WHERE id = ?', [tetap.id], conn);
    const log = await query(
      `INSERT INTO pasien_gabung_log (pasien_tetap_id, pasien_gabung_id, no_rm_tetap, no_rm_gabung, alasan, snapshot_tetap, snapshot_gabung, hasil, pilihan, pemindahan, peringatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [tetap.id, dup.id, tetap.no_rm, dup.no_rm, b.alasan, JSON.stringify(snapshotTetap), JSON.stringify(snapshotGabung), JSON.stringify(hasil),
        JSON.stringify(pilihan), JSON.stringify(pemindahan), JSON.stringify(peringatan), req.user.id],
      conn,
    );
    await audit(req, {
      aksi: 'GABUNG',
      entitas: 'pasien',
      entitasId: tetap.id,
      data: { pasien_gabung_id: dup.id, no_rm_gabung: dup.no_rm, no_rm_tetap: tetap.no_rm, log_id: log.insertId, alasan: b.alasan, dipindah: pemindahan.tabel, bentrok: pemindahan.bentrok.length },
    }, conn);

    // Setelah commit: SATUSEHAT mencari ulang IHS (NIK/identitas bisa berubah), modul lain boleh menyesuaikan.
    onCommit(conn, () => emitEvent('pasien.diubah', { pasienId: tetap.id }));
    onCommit(conn, () => emitEvent('pasien.digabung', { pasienId: tetap.id, duplikatId: dup.id, logId: log.insertId }));

    return {
      log_id: log.insertId,
      pasien_tetap_id: tetap.id,
      pasien_gabung_id: dup.id,
      no_rm_tetap: tetap.no_rm,
      no_rm_gabung: dup.no_rm,
      dipindah: pemindahan.tabel,
      bentrok: pemindahan.bentrok.map((x) => ({ tabel: x.tabel, aksi: x.aksi })),
      peringatan: peringatan.filter((p) => p.kode === 'IHS_BERBEDA').map((p) => p.pesan),
    };
  });
}

// ---------------------------------------------------------------------------
// RIWAYAT
// ---------------------------------------------------------------------------
export async function riwayat({ q, page = 1, limit = 20, pasien_id: pasienId } = {}) {
  const lim = Math.min(100, Math.max(1, Number(limit) || 20));
  const pg = Math.max(1, Number(page) || 1);
  const where = ['1=1'];
  const params = [];
  if (pasienId) {
    where.push('(l.pasien_tetap_id = ? OR l.pasien_gabung_id = ?)');
    params.push(Number(pasienId), Number(pasienId));
  }
  if (q) {
    where.push('(l.no_rm_tetap = ? OR l.no_rm_gabung = ? OR pt.nama LIKE ?)');
    params.push(q, q, `%${String(q).toUpperCase()}%`);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT l.id, l.pasien_tetap_id, l.pasien_gabung_id, l.no_rm_tetap, l.no_rm_gabung, l.alasan, l.created_at,
              pt.nama AS nama_tetap, JSON_UNQUOTE(JSON_EXTRACT(l.snapshot_gabung, '$.nama')) AS nama_gabung, u.nama AS oleh
         FROM pasien_gabung_log l JOIN pasien pt ON pt.id = l.pasien_tetap_id LEFT JOIN pengguna u ON u.id = l.created_by
         ${w} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [...params, lim, (pg - 1) * lim],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM pasien_gabung_log l JOIN pasien pt ON pt.id = l.pasien_tetap_id ${w}`, params),
  ]);
  return { rows, meta: pageMeta({ page: pg, limit: lim }, Number(count.total)) };
}

export async function riwayatDetail(id) {
  const row = await queryOne(
    `SELECT l.*, u.nama AS oleh FROM pasien_gabung_log l LEFT JOIN pengguna u ON u.id = l.created_by WHERE l.id = ?`,
    [id],
  );
  if (!row) throw NotFound('Log penggabungan');
  return row;
}
