/**
 * Layanan PENGKAJIAN REKAM MEDIS — kerangka sampel, sampling, saran otomatis instrumen,
 * penyimpanan hasil kaji & rekap laporan. Lihat module.js untuk daftar endpoint.
 */
import crypto from 'node:crypto';
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { formatDateTime } from '../../utils/date.js';
import { ambilSampel, butirBerlaku, hitungSkor, instrumenSaatIni, saranSlovin } from './instrumen.js';

const n = (v) => Number(v ?? 0);
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const json = (v) => (v == null ? null : typeof v === 'string' ? JSON.parse(v) : v);
const rata = (arr) => {
  const xs = arr.filter((x) => x != null).map(Number);
  return xs.length ? r2(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
};

/** Inisial nama (daftar sampel tidak menampilkan nama lengkap pasien — minimisasi data). */
export function inisial(nama) {
  return String(nama ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((s) => `${s[0]}.`)
    .join(' ');
}

// ---- Kerangka sampel ------------------------------------------------------------------
const STRATA_SQL = {
  ACAK: 'NULL',
  STRATA_UNIT: 'u.nama',
  STRATA_DPJP: `COALESCE(${NAMA_NAKES_SQL('d')}, '(tanpa DPJP)')`,
  STRATA_JENIS: 'k.jenis',
};

function whereKerangka(f) {
  const where = ["k.status = 'SELESAI'", 'k.waktu_selesai >= ?', 'k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)', 'k.jenis IN (?)'];
  const params = [f.periode_dari, f.periode_sampai, f.jenis_kunjungan];
  if (f.unit_ids?.length) {
    where.push('k.unit_id IN (?)');
    params.push(f.unit_ids);
  }
  if (!f.sertakan_rahasia) where.push('COALESCE(p.is_rahasia, 0) = 0');
  return { where: where.join(' AND '), params };
}

/** Populasi (kerangka sampel) — baris ringkas untuk sampling, urut stabil per id. */
async function populasi(f, metode = 'ACAK') {
  const { where, params } = whereKerangka(f);
  return query(
    `SELECT k.id, k.jenis, k.unit_id, k.dokter_id, ${STRATA_SQL[metode] ?? 'NULL'} AS strata
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id LEFT JOIN nakes d ON d.id = k.dokter_id
      WHERE ${where} ORDER BY k.id`,
    params,
  );
}

export async function pratinjauPopulasi(f) {
  const { where, params } = whereKerangka(f);
  const [tot, perJenis, perUnit] = await Promise.all([
    queryOne(`SELECT COUNT(*) AS n FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE ${where}`, params),
    query(`SELECT k.jenis, COUNT(*) AS n FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE ${where} GROUP BY k.jenis ORDER BY k.jenis`, params),
    query(`SELECT u.nama AS unit, COUNT(*) AS n FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id WHERE ${where} GROUP BY u.id, u.nama ORDER BY n DESC LIMIT 50`, params),
  ]);
  const N = n(tot?.n);
  return {
    populasi: N,
    saran_slovin_10: saranSlovin(N, 0.1),
    saran_slovin_5: saranSlovin(N, 0.05),
    per_jenis: perJenis.map((r) => ({ jenis: r.jenis, n: n(r.n) })),
    per_unit: perUnit.map((r) => ({ unit: r.unit, n: n(r.n) })),
  };
}

async function isiSampel(conn, pengkajianId, f, metode, besar, seed) {
  const pop = await populasi(f, metode);
  if (!pop.length) throw BadRequest('Tidak ada rekam medis (kunjungan selesai) pada kerangka sampel ini');
  const terpilih = ambilSampel(pop, besar, metode, seed);
  await query('DELETE FROM rm_pengkajian_sampel WHERE pengkajian_id = ?', [pengkajianId], conn);
  const rows = terpilih.map((s, i) => [pengkajianId, i + 1, s.id, s.strata == null ? null : String(s.strata).slice(0, 150), s.jenis, s.unit_id ?? null, s.dokter_id ?? null]);
  if (rows.length) {
    await query('INSERT INTO rm_pengkajian_sampel (pengkajian_id, urutan, kunjungan_id, strata, jenis, unit_id, dokter_id) VALUES ?', [rows], conn);
  }
  await query('UPDATE rm_pengkajian SET populasi = ? WHERE id = ?', [pop.length, pengkajianId], conn);
  return { populasi: pop.length, sampel: rows.length };
}

const seedAcak = () => crypto.randomInt(1, 2 ** 31 - 1);

export async function buatPengkajian(b, userId) {
  return transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'PRM');
    const seed = b.seed ?? seedAcak();
    const r = await query(
      `INSERT INTO rm_pengkajian (no_pengkajian, judul, periode_dari, periode_sampai, jenis_kunjungan, unit_ids, metode, besar_sampel, seed, sertakan_rahasia, instrumen, catatan, dibuat_oleh)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.judul, b.periode_dari, b.periode_sampai, JSON.stringify(b.jenis_kunjungan), b.unit_ids?.length ? JSON.stringify(b.unit_ids) : null, b.metode, b.besar_sampel, seed,
        b.sertakan_rahasia ? 1 : 0, JSON.stringify(instrumenSaatIni()), b.catatan ?? null, userId],
      conn,
    );
    const hasil = await isiSampel(conn, r.insertId, b, b.metode, b.besar_sampel, seed);
    return { id: r.insertId, no_pengkajian: no, seed, ...hasil };
  });
}

async function headerKunci(conn, id) {
  const h = await queryOne('SELECT * FROM rm_pengkajian WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id], conn);
  if (!h) throw NotFound('Pengkajian rekam medis');
  return { ...h, jenis_kunjungan: json(h.jenis_kunjungan), unit_ids: json(h.unit_ids), instrumen: json(h.instrumen) };
}

export async function ambilUlang(id, { seed, besar_sampel }) {
  return transaction(async (conn) => {
    const h = await headerKunci(conn, id);
    if (h.status !== 'BERJALAN') throw Conflict('Pengkajian sudah ditutup');
    const sudah = await queryOne("SELECT COUNT(*) AS n FROM rm_pengkajian_sampel WHERE pengkajian_id = ? AND (status = 'SELESAI' OR kuantitatif IS NOT NULL)", [id], conn);
    if (n(sudah?.n)) throw Conflict('Sampel tidak dapat diambil ulang: sudah ada rekam medis yang dikaji');
    const s = seed ?? seedAcak();
    const besar = besar_sampel ?? h.besar_sampel;
    await query('UPDATE rm_pengkajian SET seed = ?, besar_sampel = ? WHERE id = ?', [s, besar, id], conn);
    const f = { periode_dari: String(h.periode_dari).slice(0, 10), periode_sampai: String(h.periode_sampai).slice(0, 10), jenis_kunjungan: h.jenis_kunjungan, unit_ids: h.unit_ids, sertakan_rahasia: Boolean(h.sertakan_rahasia) };
    return { seed: s, ...(await isiSampel(conn, id, f, h.metode, besar, s)) };
  });
}

export async function tutup(id, { kesimpulan }, userId) {
  return transaction(async (conn) => {
    const h = await headerKunci(conn, id);
    if (h.status !== 'BERJALAN') throw Conflict('Pengkajian sudah ditutup');
    const belum = await queryOne("SELECT COUNT(*) AS n FROM rm_pengkajian_sampel WHERE pengkajian_id = ? AND status <> 'SELESAI'", [id], conn);
    if (n(belum?.n)) throw Conflict(`Masih ada ${n(belum.n)} rekam medis sampel yang belum selesai dikaji`);
    await query("UPDATE rm_pengkajian SET status = 'SELESAI', kesimpulan = ?, selesai_oleh = ?, selesai_at = ? WHERE id = ?", [kesimpulan, userId, formatDateTime(), id], conn);
    return { id, status: 'SELESAI' };
  });
}

export async function hapus(id) {
  return transaction(async (conn) => {
    const h = await headerKunci(conn, id);
    if (h.status !== 'BERJALAN') throw Conflict('Pengkajian yang sudah ditutup tidak dapat dihapus');
    const sudah = await queryOne("SELECT COUNT(*) AS n FROM rm_pengkajian_sampel WHERE pengkajian_id = ? AND status = 'SELESAI'", [id], conn);
    if (n(sudah?.n)) throw Conflict('Pengkajian yang sudah memiliki hasil kaji tidak dapat dihapus');
    await query('UPDATE rm_pengkajian SET deleted_at = NOW() WHERE id = ?', [id], conn);
    return { id };
  });
}

// ---- Baca ---------------------------------------------------------------------------
const SELECT_HEADER = `SELECT h.*, DATE_FORMAT(h.periode_dari, '%Y-%m-%d') AS periode_dari, DATE_FORMAT(h.periode_sampai, '%Y-%m-%d') AS periode_sampai,
       pb.nama AS dibuat_nama, ps.nama AS selesai_nama,
       (SELECT COUNT(*) FROM rm_pengkajian_sampel s WHERE s.pengkajian_id = h.id) AS jumlah_sampel,
       (SELECT COUNT(*) FROM rm_pengkajian_sampel s WHERE s.pengkajian_id = h.id AND s.status = 'SELESAI') AS jumlah_dikaji,
       (SELECT AVG(s.skor_kuantitatif) FROM rm_pengkajian_sampel s WHERE s.pengkajian_id = h.id AND s.status = 'SELESAI') AS rata_kuantitatif,
       (SELECT AVG(s.skor_kualitatif) FROM rm_pengkajian_sampel s WHERE s.pengkajian_id = h.id AND s.status = 'SELESAI') AS rata_kualitatif,
       (SELECT AVG(s.lengkap) * 100 FROM rm_pengkajian_sampel s WHERE s.pengkajian_id = h.id AND s.status = 'SELESAI' AND s.lengkap IS NOT NULL) AS persen_lengkap
  FROM rm_pengkajian h LEFT JOIN pengguna pb ON pb.id = h.dibuat_oleh LEFT JOIN pengguna ps ON ps.id = h.selesai_oleh`;

const bentukHeader = (h) =>
  h && {
    ...h,
    jenis_kunjungan: json(h.jenis_kunjungan),
    unit_ids: json(h.unit_ids),
    instrumen: json(h.instrumen),
    jumlah_sampel: n(h.jumlah_sampel),
    jumlah_dikaji: n(h.jumlah_dikaji),
    rata_kuantitatif: r2(h.rata_kuantitatif == null ? null : Number(h.rata_kuantitatif)),
    rata_kualitatif: r2(h.rata_kualitatif == null ? null : Number(h.rata_kualitatif)),
    persen_lengkap: r2(h.persen_lengkap == null ? null : Number(h.persen_lengkap)),
  };

export async function daftar({ status, tahun }) {
  const where = ['h.deleted_at IS NULL'];
  const params = [];
  if (status) {
    where.push('h.status = ?');
    params.push(status);
  }
  if (tahun) {
    where.push('YEAR(h.periode_dari) = ?');
    params.push(Number(tahun));
  }
  return (await query(`${SELECT_HEADER} WHERE ${where.join(' AND ')} ORDER BY h.periode_dari DESC, h.id DESC LIMIT 200`, params)).map(bentukHeader);
}

export async function getHeader(id) {
  const h = await queryOne(`${SELECT_HEADER} WHERE h.id = ? AND h.deleted_at IS NULL`, [id]);
  if (!h) throw NotFound('Pengkajian rekam medis');
  return bentukHeader(h);
}

const SELECT_SAMPEL = `SELECT s.*, k.no_registrasi, k.waktu_daftar, k.waktu_selesai, p.no_rm, p.nama AS pasien_nama, u.nama AS unit_nama,
       ${NAMA_NAKES_SQL('d')} AS dokter_nama, pg.nama AS pengkaji_nama
  FROM rm_pengkajian_sampel s JOIN kunjungan k ON k.id = s.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
  LEFT JOIN unit u ON u.id = s.unit_id LEFT JOIN nakes d ON d.id = s.dokter_id LEFT JOIN pengguna pg ON pg.id = s.pengkaji_id`;

const bentukSampel = (s, { lengkap = false } = {}) => {
  const { pasien_nama, ...rest } = s;
  return {
    ...rest,
    // Daftar: inisial saja. Nama lengkap hanya di detail (setelah cek akses & tercatat di log akses RM).
    pasien_nama: lengkap ? pasien_nama : inisial(pasien_nama),
    kuantitatif: json(s.kuantitatif),
    kuantitatif_auto: json(s.kuantitatif_auto),
    kualitatif: json(s.kualitatif),
    skor_kuantitatif: s.skor_kuantitatif == null ? null : Number(s.skor_kuantitatif),
    skor_kualitatif: s.skor_kualitatif == null ? null : Number(s.skor_kualitatif),
  };
};

export async function daftarSampel(id) {
  return (await query(`${SELECT_SAMPEL} WHERE s.pengkajian_id = ? ORDER BY s.urutan`, [id])).map((s) => bentukSampel(s));
}

export async function getSampelRingkas(sid) {
  const s = await queryOne('SELECT s.*, k.pasien_id FROM rm_pengkajian_sampel s JOIN kunjungan k ON k.id = s.kunjungan_id WHERE s.id = ?', [sid]);
  if (!s) throw NotFound('Sampel rekam medis');
  const h = await queryOne('SELECT id, status, instrumen, deleted_at FROM rm_pengkajian WHERE id = ?', [s.pengkajian_id]);
  if (!h || h.deleted_at) throw NotFound('Pengkajian rekam medis');
  return { s, h: { ...h, instrumen: json(h.instrumen) } };
}

/**
 * Saran otomatis butir kuantitatif dari data RME (bukti = jumlah catatan yang ditemukan).
 * YA bila data ada; TIDAK bila tidak ada; NA bila butir tidak berlaku. Pengkaji tetap memutuskan
 * (mis. CPPT ada tetapi tidak ditandatangani → TIDAK).
 */
export async function saranOtomatis(kid) {
  const f = await queryOne(
    `SELECT k.jenis, k.dokter_id, k.cara_pulang, k.keadaan_pulang, k.pasien_id,
            (p.nama IS NOT NULL AND p.no_rm IS NOT NULL AND p.tanggal_lahir IS NOT NULL AND p.jenis_kelamin IS NOT NULL
               AND (p.nik IS NOT NULL OR p.no_identitas_lain IS NOT NULL)) AS identitas,
            (SELECT COUNT(*) FROM asesmen a JOIN form_template ft ON ft.id = a.template_id
              WHERE a.kunjungan_id = k.id AND a.deleted_at IS NULL AND ft.kategori LIKE 'ASESMEN%') AS asesmen,
            (SELECT COUNT(*) FROM tanda_vital t WHERE t.kunjungan_id = k.id AND t.deleted_at IS NULL) AS ttv,
            (SELECT COUNT(*) FROM triase t WHERE t.kunjungan_id = k.id) AS triase,
            (SELECT COUNT(*) FROM cppt c WHERE c.kunjungan_id = k.id AND c.deleted_at IS NULL) AS cppt,
            (SELECT COUNT(*) FROM cppt c WHERE c.kunjungan_id = k.id AND c.deleted_at IS NULL AND (c.penulis_id = k.dokter_id OR c.is_verified = 1)) AS cppt_dpjp,
            (SELECT COUNT(*) FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER') AS diagnosis,
            (SELECT COUNT(*) FROM prosedur pr WHERE pr.kunjungan_id = k.id) AS prosedur,
            (SELECT COUNT(*) FROM tindakan t JOIN layanan l ON l.id = t.layanan_id
              WHERE t.kunjungan_id = k.id AND t.deleted_at IS NULL AND l.kategori IN ('TINDAKAN','OPERASI')) AS tindakan,
            (SELECT COUNT(*) FROM consent c WHERE c.jenis = 'GENERAL' AND c.status = 'DITANDATANGANI'
              AND (c.kunjungan_id = k.id OR (c.kunjungan_id IS NULL AND c.pasien_id = k.pasien_id))) AS consent,
            (SELECT COUNT(*) FROM tte_dokumen td WHERE td.kunjungan_id = k.id AND td.jenis IN ('RESUME_MEDIS','RINGKASAN_PULANG') AND td.status = 'DITANDATANGANI') AS tte_resume
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?`,
    [kid],
  ).catch(async (err) => {
    // Tabel opsional (consent/tte) belum ada di instalasi lama → saran tanpa butir tsb.
    if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
    return null;
  });
  if (!f) return { saran: {}, bukti: {} };
  const yt = (c) => (n(c) > 0 ? 'YA' : 'TIDAK');
  const resumeOk = f.jenis === 'RI' ? Boolean(f.cara_pulang && f.keadaan_pulang && n(f.diagnosis)) : n(f.diagnosis) > 0;
  const saran = {
    IDENTITAS: n(f.identitas) ? 'YA' : 'TIDAK',
    ASESMEN_AWAL: yt(f.asesmen),
    TTV: yt(f.ttv),
    TRIASE: f.jenis === 'IGD' ? yt(f.triase) : 'NA',
    CPPT: yt(f.cppt),
    DIAGNOSIS: yt(f.diagnosis),
    PROSEDUR: n(f.prosedur) ? 'YA' : n(f.tindakan) ? 'TIDAK' : 'NA',
    CONSENT: yt(f.consent),
    RESUME: resumeOk || n(f.tte_resume) ? 'YA' : 'TIDAK',
    TTD_DPJP: f.dokter_id && (n(f.cppt_dpjp) || n(f.tte_resume)) ? 'YA' : 'TIDAK',
  };
  const bukti = {
    ASESMEN_AWAL: `${n(f.asesmen)} asesmen`,
    TTV: `${n(f.ttv)} catatan TTV`,
    TRIASE: `${n(f.triase)} triase`,
    CPPT: `${n(f.cppt)} CPPT`,
    DIAGNOSIS: `${n(f.diagnosis)} diagnosis utama`,
    PROSEDUR: `${n(f.prosedur)} prosedur ICD-9-CM · ${n(f.tindakan)} tindakan`,
    CONSENT: `${n(f.consent)} persetujuan umum ditandatangani`,
    RESUME: `${f.jenis === 'RI' ? `cara pulang ${f.cara_pulang ?? '-'}, keadaan ${f.keadaan_pulang ?? '-'}` : 'diagnosis akhir'}${n(f.tte_resume) ? ' · resume ber-TTE' : ''}`,
    TTD_DPJP: `${n(f.cppt_dpjp)} CPPT ditulis/diverifikasi DPJP${n(f.tte_resume) ? ' · TTE resume' : ''}`,
  };
  return { saran, bukti };
}

export async function detailSampel(sid) {
  const s = await queryOne(`${SELECT_SAMPEL} WHERE s.id = ?`, [sid]);
  if (!s) throw NotFound('Sampel rekam medis');
  const { saran, bukti } = await saranOtomatis(s.kunjungan_id);
  return { ...bentukSampel(s, { lengkap: true }), saran, bukti };
}

/** Simpan hasil kaji satu RM sampel. `selesai` = tandai selesai (semua butir kuantitatif berlaku wajib terisi). */
export async function simpanKaji(sid, b, userId) {
  return transaction(async (conn) => {
    const s = await queryOne('SELECT s.*, h.status AS h_status, h.instrumen FROM rm_pengkajian_sampel s JOIN rm_pengkajian h ON h.id = s.pengkajian_id WHERE s.id = ? AND h.deleted_at IS NULL FOR UPDATE', [sid], conn);
    if (!s) throw NotFound('Sampel rekam medis');
    if (s.h_status !== 'BERJALAN') throw Conflict('Pengkajian sudah ditutup — hasil tidak dapat diubah');
    const ins = json(s.instrumen);
    const berlaku = butirBerlaku(ins, s.jenis);
    const kodeKuan = new Set(ins.kuantitatif.map((x) => x.kode));
    const kodeKual = new Set(ins.kualitatif.map((x) => x.kode));
    for (const k of Object.keys(b.kuantitatif ?? {})) if (!kodeKuan.has(k)) throw BadRequest(`Butir kuantitatif tidak dikenal: ${k}`);
    for (const k of Object.keys(b.kualitatif ?? {})) if (!kodeKual.has(k)) throw BadRequest(`Butir kualitatif tidak dikenal: ${k}`);
    // Butir yang tidak berlaku untuk jenis kunjungan ini selalu NA.
    const kuan = Object.fromEntries(ins.kuantitatif.map((x) => [x.kode, berlaku.some((y) => y.kode === x.kode) ? (b.kuantitatif?.[x.kode] ?? null) : 'NA']).filter(([, v]) => v != null));
    const kual = Object.fromEntries(ins.kualitatif.map((x) => [x.kode, b.kualitatif?.[x.kode] ?? null]));
    if (b.selesai) {
      const kosong = berlaku.filter((x) => !kuan[x.kode]);
      if (kosong.length) throw BadRequest(`Butir kelengkapan belum dinilai: ${kosong.map((x) => x.label.split(' (')[0]).join(', ')}`);
    }
    const skor = hitungSkor(ins, s.jenis, kuan, kual);
    const auto = s.kuantitatif_auto ? null : (await saranOtomatis(s.kunjungan_id)).saran;
    await query(
      `UPDATE rm_pengkajian_sampel SET kuantitatif = ?, kualitatif = ?, catatan = ?, skor_kuantitatif = ?, skor_kualitatif = ?, lengkap = ?,
              kuantitatif_auto = COALESCE(kuantitatif_auto, ?), status = ?, pengkaji_id = ?, dikaji_at = ? WHERE id = ?`,
      [JSON.stringify(kuan), JSON.stringify(kual), b.catatan ?? null, skor.skor_kuantitatif, skor.skor_kualitatif, skor.lengkap, auto ? JSON.stringify(auto) : null,
        b.selesai ? 'SELESAI' : 'BELUM', userId, formatDateTime(), sid],
      conn,
    );
    return { id: sid, ...skor, status: b.selesai ? 'SELESAI' : 'BELUM' };
  });
}

// ---- Laporan ---------------------------------------------------------------------------
function rekapKelompok(rows, kunci, label) {
  const g = new Map();
  for (const r of rows) {
    const k = r[kunci] ?? '-';
    if (!g.has(k)) g.set(k, { [label]: r[`${label}`] ?? '-', n: 0, kuan: [], kual: [], lengkap: [] });
    const x = g.get(k);
    x.n++;
    x.kuan.push(r.skor_kuantitatif);
    x.kual.push(r.skor_kualitatif);
    if (r.lengkap != null) x.lengkap.push(Number(r.lengkap) * 100);
  }
  return [...g.values()]
    .map((x) => ({ [label]: x[label], jumlah: x.n, rata_kuantitatif: rata(x.kuan), rata_kualitatif: rata(x.kual), persen_lengkap: rata(x.lengkap) }))
    .sort((a, b) => (a.rata_kuantitatif ?? 101) - (b.rata_kuantitatif ?? 101) || String(a[label]).localeCompare(String(b[label])));
}

export async function laporan(id) {
  const h = await getHeader(id);
  const rows = (
    await query(
      `SELECT s.*, u.nama AS unit_nama, ${NAMA_NAKES_SQL('d')} AS dokter_nama
         FROM rm_pengkajian_sampel s LEFT JOIN unit u ON u.id = s.unit_id LEFT JOIN nakes d ON d.id = s.dokter_id
        WHERE s.pengkajian_id = ? AND s.status = 'SELESAI'`,
      [id],
    )
  ).map((s) => ({ ...s, dokter_nama: s.dokter_nama ?? '(tanpa DPJP)', kuantitatif: json(s.kuantitatif) ?? {}, kuantitatif_auto: json(s.kuantitatif_auto) ?? {}, kualitatif: json(s.kualitatif) ?? {} }));
  const ins = h.instrumen;
  const perButirKuan = ins.kuantitatif.map((b) => {
    let ya = 0;
    let tidak = 0;
    let na = 0;
    let cocok = 0;
    let dibanding = 0;
    for (const r of rows) {
      const v = r.kuantitatif[b.kode];
      if (v === 'YA') ya++;
      else if (v === 'TIDAK') tidak++;
      else na++;
      const a = r.kuantitatif_auto[b.kode];
      if (a && v && a !== 'NA' && v !== 'NA') {
        dibanding++;
        if (a === v) cocok++;
      }
    }
    return { kode: b.kode, label: b.label, ya, tidak, na, persen_ya: ya + tidak ? r2((ya / (ya + tidak)) * 100) : null, kesesuaian_otomatis: dibanding ? r2((cocok / dibanding) * 100) : null };
  });
  const perButirKual = ins.kualitatif.map((b) => {
    const xs = rows.map((r) => r.kualitatif[b.kode]).filter((v) => v != null).map(Number);
    const sebaran = [1, 2, 3, 4].map((s) => xs.filter((x) => x === s).length);
    return { kode: b.kode, label: b.label, dinilai: xs.length, rata_skor: xs.length ? r2(xs.reduce((a, c) => a + c, 0) / xs.length) : null, persen: xs.length ? r2((xs.reduce((a, c) => a + c, 0) / (4 * xs.length)) * 100) : null, sebaran };
  });
  return {
    pengkajian: h,
    ringkasan: {
      jumlah_sampel: h.jumlah_sampel,
      jumlah_dikaji: rows.length,
      rata_kuantitatif: rata(rows.map((r) => r.skor_kuantitatif)),
      rata_kualitatif: rata(rows.map((r) => r.skor_kualitatif)),
      persen_lengkap: rata(rows.filter((r) => r.lengkap != null).map((r) => Number(r.lengkap) * 100)),
    },
    per_unit: rekapKelompok(rows, 'unit_id', 'unit_nama'),
    per_dpjp: rekapKelompok(rows, 'dokter_id', 'dokter_nama'),
    per_jenis: rekapKelompok(rows, 'jenis', 'jenis'),
    per_butir_kuantitatif: perButirKuan,
    per_butir_kualitatif: perButirKual,
  };
}

/** Tren antar putaran (per periode) — untuk grafik perbaikan dari tahun ke tahun. */
export async function tren() {
  const rows = await daftar({});
  return rows
    .filter((h) => h.jumlah_dikaji > 0)
    .map((h) => ({ id: h.id, no_pengkajian: h.no_pengkajian, judul: h.judul, periode_dari: h.periode_dari, periode_sampai: h.periode_sampai, status: h.status, jumlah_dikaji: h.jumlah_dikaji, rata_kuantitatif: h.rata_kuantitatif, rata_kualitatif: h.rata_kualitatif, persen_lengkap: h.persen_lengkap }))
    .sort((a, b) => a.periode_dari.localeCompare(b.periode_dari) || a.id - b.id);
}
