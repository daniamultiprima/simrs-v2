/**
 * PELAPORAN SURVEILANS — logika bisnis (antrean notifikasi kasus + SKDR mingguan).
 *
 * Pemicu otomatis (event, setelah commit — tidak pernah menggagalkan pelayanan):
 *   diagnosa.dibuat    → TBC → draf SITB · HIV/IMS → draf SIHA · penyakit potensial
 *                        KLB (skdr_penyakit.segera) → draf W1 dengan tenggat PER PENYAKIT
 *                        (skdr_penyakit.tenggat_jam: dengue 3 jam — SE P2P 861/2026; campak
 *                        24 jam — SE P2P 1602/2026; lainnya 24 jam), dihitung sejak diagnosis.
 *                        Dasar: Permenkes 1/2026 (KLB, Wabah & Krisis Kesehatan) yang mencabut
 *                        Permenkes 1501/2010 & 45/2014.
 *   kunjungan.selesai  → pindai ulang semua diagnosis kunjungan (diagnosis yang diinput
 *                        koder belakangan) + pemulangan MENINGGAL → draf MPDN
 * Worker berkala: coba ulang kiriman GAGAL/SIAP (backoff), draf W2 minggu lalu.
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound, AppError } from '../../core/errors.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { emitEvent } from '../../core/events.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { kirimProgram } from './adapter.js';
import {
  assertTransisi,
  bersihkanData,
  deteksiMpdn,
  kodeMpdn,
  jedaCobaUlang,
  kurangWajib,
  MAKS_PERCOBAAN,
  mingguEpid,
  payloadKasus,
  payloadSkdr,
  programDariDiagnosa,
  rekapSkdr,
  rentangMinggu,
} from './surveilans.rules.js';

/** Program → kode integrasi pengirim. */
export const KODE_INTEGRASI = { SITB: 'SITB', SIHA: 'SIHA', W1: 'SKDR', MPDN: 'MPDN' };

export const daftarSkdr = (hanyaAktif = true) => query(`SELECT * FROM skdr_penyakit ${hanyaAktif ? 'WHERE aktif = 1' : ''} ORDER BY urutan, kode`);

async function rsInfo() {
  const s = await getAllSettings();
  return { kode_rs: s.rumah_sakit?.kode_rs || null, nama: s.rumah_sakit?.nama || null };
}

const umurHari = (tglLahir, pada) => {
  if (!tglLahir) return null;
  const a = new Date(`${String(tglLahir).slice(0, 10)}T00:00:00`);
  const b = new Date(`${String(pada).slice(0, 10)}T00:00:00`);
  return Math.floor((b - a) / 86_400_000);
};

/** Tenggat MPDN — Pedoman AMP-SR: notifikasi kematian ibu/perinatal ≤ 24 jam. */
export const TENGGAT_MPDN = { jam: 24, dasar: 'Pedoman AMP-SR — notifikasi kematian ibu/perinatal ≤ 24 jam' };
/** Tenggat W1 bila master penyakit belum diisi tenggat_jam (praktik laporan W1 Pedoman SKDR). */
export const TENGGAT_W1_BAWAAN = { jam: 24, dasar: 'Permenkes 1/2026 (kewaspadaan dini KLB); Pedoman SKDR — laporan W1 1×24 jam' };

/** Tenggat W1 sebuah penyakit SKDR (baris master) → { jam, dasar }. */
export const tenggatPenyakit = (p) =>
  p && Number(p.tenggat_jam) > 0 ? { jam: Number(p.tenggat_jam), dasar: p.dasar_tenggat || TENGGAT_W1_BAWAAN.dasar } : TENGGAT_W1_BAWAAN;

/** Normalisasi waktu kejadian (string DATETIME / ISO / Date) → 'YYYY-MM-DD HH:mm:ss'; kosong → sekarang. */
function waktuDeteksi(waktu) {
  if (!waktu) return formatDateTime();
  if (waktu instanceof Date) return formatDateTime(waktu);
  const s = String(waktu).replace('T', ' ').slice(0, 19);
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s) ? (s.length === 16 ? `${s}:00` : s) : formatDateTime();
}

/**
 * Buat draf notifikasi (idempoten lewat UNIQUE program+pasien+kunci).
 * Tenggat = terdeteksiAt + tenggatJam (jam) — disalin ke kasus agar perubahan master
 * kemudian tidak mengubah tenggat kasus yang sudah ada.
 * @returns {Promise<number|null>} id kasus baru, atau null bila sudah ada / tidak perlu
 */
export async function buatKasus({ program, pasienId, kunjunganId = null, icd = null, pemicu, kunci, data = {}, tenggatJam = null, dasarTenggat = null, terdeteksiAt = null, skdrKode = null, userId = null }) {
  // Aturan anti-ganda per episode:
  //  - SITB: satu notifikasi per pasien per 12 bulan (episode pengobatan TBC)
  //  - SIHA HIV: sekali seumur hidup (status HIV menetap) — IMS: per kunjungan
  if (program === 'SITB' || (program === 'SIHA' && data.jenis === 'HIV')) {
    const ada = await queryOne(
      `SELECT id FROM surveilans_kasus
        WHERE program = ? AND pasien_id = ? AND status <> 'DIABAIKAN'
          ${program === 'SITB' ? 'AND created_at >= NOW() - INTERVAL 12 MONTH' : "AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.jenis')) = 'HIV'"} LIMIT 1`,
      [program, pasienId],
    );
    if (ada) return null;
  }
  const deteksi = waktuDeteksi(terdeteksiAt);
  const r = await query(
    `INSERT IGNORE INTO surveilans_kasus (program, pasien_id, kunjungan_id, icd10_kode, skdr_kode, pemicu, kunci, data,
       terdeteksi_at, tenggat_jam, dasar_tenggat, batas_lapor_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${tenggatJam ? '? + INTERVAL ? HOUR' : 'NULL'}, ?)`,
    [program, pasienId, kunjunganId, icd, skdrKode, pemicu, String(kunci).slice(0, 60), JSON.stringify(data), deteksi,
      tenggatJam || null, tenggatJam ? dasarTenggat : null, ...(tenggatJam ? [deteksi, tenggatJam] : []), userId],
  );
  return r.affectedRows ? r.insertId : null;
}

/** Evaluasi satu diagnosis → draf notifikasi yang relevan. */
export async function prosesDiagnosa({ kunjunganId, icd10Kode, waktu }) {
  const k = await queryOne(
    "SELECT k.id, k.pasien_id, k.waktu_daftar, k.status FROM kunjungan k WHERE k.id = ?",
    [kunjunganId],
  );
  if (!k || k.status === 'BATAL') return [];
  const skdr = await daftarSkdr();
  const dibuat = [];
  const tgl = String(waktu ?? k.waktu_daftar ?? formatDateTime()).slice(0, 10);
  for (const hit of programDariDiagnosa(icd10Kode, skdr)) {
    let data = {};
    let tenggat = null;
    let skdrKode = null;
    let kunci = `${kunjunganId}:${icd10Kode}`;
    if (hit.program === 'SITB') data = { tanggal_diagnosis: tgl };
    if (hit.program === 'SIHA') data = { jenis: hit.sub, tanggal_tes: tgl };
    if (hit.program === 'W1') {
      data = { penyakit_skdr: `${hit.skdr.kode} — ${hit.skdr.nama}` };
      // Permenkes 1/2026 + SE P2P: tenggat per penyakit (dengue 3 jam, campak 24 jam, ...).
      tenggat = tenggatPenyakit(skdr.find((p) => p.kode === hit.skdr.kode));
      skdrKode = hit.skdr.kode;
      kunci = `${kunjunganId}:SKDR-${hit.skdr.kode}`;
    }
    const id = await buatKasus({
      program: hit.program, pasienId: k.pasien_id, kunjunganId, icd: icd10Kode, pemicu: 'diagnosa', kunci, data,
      tenggatJam: tenggat?.jam ?? null, dasarTenggat: tenggat?.dasar ?? null, terdeteksiAt: waktu ?? null, skdrKode,
    });
    if (id) dibuat.push({ id, program: hit.program });
  }
  return dibuat;
}

/** Pindai seluruh diagnosis kunjungan + cek kematian (MPDN). */
export async function prosesKunjunganSelesai(kunjunganId) {
  const dx = await query('SELECT icd10_kode, created_at FROM diagnosa WHERE kunjungan_id = ?', [kunjunganId]);
  const dibuat = [];
  for (const d of dx) dibuat.push(...(await prosesDiagnosa({ kunjunganId, icd10Kode: d.icd10_kode, waktu: d.created_at })));

  const k = await queryOne(
    `SELECT k.id, k.pasien_id, k.cara_pulang, k.keadaan_pulang, k.waktu_selesai, p.jenis_kelamin, p.tanggal_lahir
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?`,
    [kunjunganId],
  );
  const meninggal = k && (k.cara_pulang === 'MENINGGAL' || String(k.keadaan_pulang ?? '').startsWith('MENINGGAL'));
  if (meninggal) {
    const waktu = k.waktu_selesai ?? formatDateTime();
    const uh = umurHari(k.tanggal_lahir, waktu);
    const kategori = deteksiMpdn({ jenisKelamin: k.jenis_kelamin, umurHari: uh, kodeDiagnosa: dx.map((d) => d.icd10_kode) });
    if (kategori) {
      // Kode yang dilaporkan = penyebab pemicu kategori (O… untuk ibu, P… untuk neonatal), bukan sekadar primer.
      const urut = await query("SELECT icd10_kode FROM diagnosa WHERE kunjungan_id = ? AND icd10_kode IS NOT NULL ORDER BY tipe = 'PRIMER' DESC, id", [kunjunganId]);
      const kodePenyebab = kodeMpdn(kategori, urut.map((d) => d.icd10_kode));
      const primer = kodePenyebab ? { icd10_kode: kodePenyebab } : null;
      const data = { kategori, waktu_kematian: String(waktu).slice(0, 16).replace('T', ' '), tempat_kematian: 'RS', ...(kategori === 'NEONATAL' && uh != null ? { usia_hari: uh } : {}), ...(primer ? { penyebab_langsung: primer.icd10_kode } : {}) };
      // Pedoman AMP-SR: notifikasi kematian ibu/perinatal ≤ 24 jam sejak kematian.
      const id = await buatKasus({
        program: 'MPDN', pasienId: k.pasien_id, kunjunganId, icd: primer?.icd10_kode ?? null, pemicu: 'kematian', kunci: `${kunjunganId}:${kategori}`, data,
        tenggatJam: TENGGAT_MPDN.jam, dasarTenggat: TENGGAT_MPDN.dasar, terdeteksiAt: waktu,
      });
      if (id) dibuat.push({ id, program: 'MPDN' });
    }
  }
  return dibuat;
}

// ---- Baca ---------------------------------------------------------------------------
const KASUS_COLS = `s.*, p.no_rm, p.nama AS pasien_nama, p.nik, p.jenis_kelamin, p.tanggal_lahir, p.is_rahasia,
  k.no_registrasi, k.waktu_daftar, u.nama AS unit_nama, i.nama AS icd10_nama, pv.nama AS diverifikasi_nama,
  sp.nama AS skdr_nama,
  IF(s.batas_lapor_at IS NOT NULL AND s.status IN ('DRAFT','SIAP','PROSES','GAGAL'), TIMESTAMPDIFF(MINUTE, NOW(), s.batas_lapor_at), NULL) AS sisa_menit,
  IF(s.batas_lapor_at IS NOT NULL AND s.dikirim_at IS NOT NULL AND s.status IN ('TERKIRIM','DILAPORKAN_MANUAL'), s.dikirim_at <= s.batas_lapor_at, NULL) AS tepat_waktu`;
// sisa_menit  : menit menuju tenggat untuk kasus yang BELUM dilaporkan (negatif = lewat tenggat)
// tepat_waktu : kasus yang sudah dilaporkan — 1 tepat waktu, 0 terlambat
const KASUS_FROM = `surveilans_kasus s
  JOIN pasien p ON p.id = s.pasien_id
  LEFT JOIN kunjungan k ON k.id = s.kunjungan_id
  LEFT JOIN unit u ON u.id = k.unit_id
  LEFT JOIN icd10 i ON i.kode = s.icd10_kode
  LEFT JOIN skdr_penyakit sp ON sp.kode = s.skdr_kode
  LEFT JOIN pengguna pv ON pv.id = s.diverifikasi_by`;

export async function listKasus({ program, status, q, dari, sampai, tenggat, bolehSiha, page = 1, limit = 50 }) {
  const where = ['1=1'];
  const params = [];
  // tenggat=LEWAT → belum dilaporkan & melewati tenggat · SEGERA → belum dilaporkan, tenggat <= 60 menit lagi
  if (tenggat === 'LEWAT') where.push("s.batas_lapor_at IS NOT NULL AND s.status IN ('DRAFT','SIAP','PROSES','GAGAL') AND s.batas_lapor_at < NOW()");
  if (tenggat === 'SEGERA') where.push("s.batas_lapor_at IS NOT NULL AND s.status IN ('DRAFT','SIAP','PROSES','GAGAL') AND s.batas_lapor_at >= NOW() AND s.batas_lapor_at <= NOW() + INTERVAL 60 MINUTE");
  if (!bolehSiha) where.push("s.program <> 'SIHA'");
  if (program) {
    where.push('s.program = ?');
    params.push(program);
  }
  if (status) {
    where.push('s.status IN (?)');
    params.push(String(status).split(','));
  }
  if (dari) {
    where.push('s.created_at >= ?');
    params.push(`${dari} 00:00:00`);
  }
  if (sampai) {
    where.push('s.created_at <= ?');
    params.push(`${sampai} 23:59:59`);
  }
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR s.icd10_kode LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `${q}%`);
  }
  const w = where.join(' AND ');
  const offset = (page - 1) * limit;
  const [rows, total, ringkas, tg] = await Promise.all([
    query(
      `SELECT ${KASUS_COLS} FROM ${KASUS_FROM} WHERE ${w}
        ORDER BY FIELD(s.status,'GAGAL','DRAFT','SIAP','PROSES','TERKIRIM','DILAPORKAN_MANUAL','DIABAIKAN'), s.batas_lapor_at IS NULL, s.batas_lapor_at, s.id DESC
        LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM ${KASUS_FROM} WHERE ${w}`, params),
    query(`SELECT s.program, s.status, COUNT(*) AS n FROM surveilans_kasus s ${bolehSiha ? '' : "WHERE s.program <> 'SIHA'"} GROUP BY s.program, s.status`),
    queryOne(
      `SELECT COALESCE(SUM(s.batas_lapor_at < NOW()), 0) AS lewat,
              COALESCE(SUM(s.batas_lapor_at >= NOW() AND s.batas_lapor_at <= NOW() + INTERVAL 60 MINUTE), 0) AS segera
         FROM surveilans_kasus s
        WHERE s.batas_lapor_at IS NOT NULL AND s.status IN ('DRAFT','SIAP','PROSES','GAGAL') ${bolehSiha ? '' : "AND s.program <> 'SIHA'"}`,
    ),
  ]);
  return { rows, total: Number(total.n), ringkas, tenggat: { lewat: Number(tg.lewat), segera: Number(tg.segera) } };
}

export async function getKasus(id) {
  const row = await queryOne(`SELECT ${KASUS_COLS} FROM ${KASUS_FROM} WHERE s.id = ?`, [id]);
  if (!row) throw NotFound('Notifikasi kasus');
  return row;
}

// ---- Laporan kepatuhan ketepatan waktu ------------------------------------------------
/** Kondisi SQL "sudah dilaporkan" (terkirim via adapter / ditandai dilaporkan manual). */
const SQL_DILAPOR = "(s.status IN ('TERKIRIM','DILAPORKAN_MANUAL') AND s.dikirim_at IS NOT NULL)";

/**
 * Ketepatan waktu pelaporan W1 (per penyakit) & MPDN per periode DETEKSI (terdeteksi_at).
 *   tepat      : dilaporkan (terkirim / manual) ≤ tenggat
 *   terlambat  : dilaporkan > tenggat
 *   belum_lewat: belum dilaporkan & tenggat sudah lewat (dihitung TIDAK tepat)
 *   berjalan   : belum dilaporkan & masih dalam tenggat (tidak masuk penyebut persentase)
 * Kasus DIABAIKAN (bukan kasus wajib lapor) tidak dihitung.
 */
export async function kepatuhan({ dari, sampai, program }) {
  const where = ['s.batas_lapor_at IS NOT NULL', "s.status <> 'DIABAIKAN'", "s.program IN ('W1','MPDN')", 's.terdeteksi_at BETWEEN ? AND ?'];
  const params = [`${dari} 00:00:00`, `${sampai} 23:59:59`];
  if (program) {
    where.push('s.program = ?');
    params.push(program);
  }
  const w = where.join(' AND ');
  const rows = await query(
    `SELECT s.program, s.skdr_kode, MAX(sp.nama) AS nama_skdr,
            MAX(s.tenggat_jam) AS tenggat_jam, MIN(s.tenggat_jam) AS tenggat_min, MAX(s.dasar_tenggat) AS dasar_tenggat,
            COUNT(*) AS total,
            SUM(${SQL_DILAPOR} AND s.dikirim_at <= s.batas_lapor_at) AS tepat,
            SUM(${SQL_DILAPOR} AND s.dikirim_at > s.batas_lapor_at) AS terlambat,
            SUM(NOT ${SQL_DILAPOR} AND s.batas_lapor_at < NOW()) AS belum_lewat,
            SUM(NOT ${SQL_DILAPOR} AND s.batas_lapor_at >= NOW()) AS berjalan,
            ROUND(AVG(IF(${SQL_DILAPOR}, TIMESTAMPDIFF(MINUTE, s.terdeteksi_at, s.dikirim_at), NULL))) AS rerata_menit_lapor
       FROM surveilans_kasus s LEFT JOIN skdr_penyakit sp ON sp.kode = s.skdr_kode
      WHERE ${w}
      GROUP BY s.program, s.skdr_kode
      ORDER BY s.program DESC, MAX(s.tenggat_jam), s.skdr_kode`,
    params,
  );
  const rapikan = (r) => {
    const o = { ...r };
    for (const k of ['total', 'tepat', 'terlambat', 'belum_lewat', 'berjalan']) o[k] = Number(r[k] ?? 0);
    const penyebut = o.tepat + o.terlambat + o.belum_lewat;
    o.persen_tepat = penyebut ? Math.round((o.tepat / penyebut) * 1000) / 10 : null;
    return o;
  };
  const baris = rows.map((r) => {
    const o = rapikan(r);
    o.penyakit = r.program === 'MPDN' ? 'Kematian ibu & perinatal (MPDN)' : r.nama_skdr ? `${r.skdr_kode} — ${r.nama_skdr}` : 'Penyakit potensial KLB (tanpa kode SKDR)';
    o.tenggat_jam = r.tenggat_jam == null ? null : Number(r.tenggat_jam);
    // Tenggat berubah di tengah periode (master diubah) → ditandai agar pembaca tahu.
    o.tenggat_berubah = r.tenggat_min != null && Number(r.tenggat_min) !== Number(r.tenggat_jam);
    o.rerata_menit_lapor = r.rerata_menit_lapor == null ? null : Number(r.rerata_menit_lapor);
    delete o.tenggat_min;
    delete o.nama_skdr;
    return o;
  });
  const total = rapikan(
    baris.reduce(
      (a, r) => ({ total: a.total + r.total, tepat: a.tepat + r.tepat, terlambat: a.terlambat + r.terlambat, belum_lewat: a.belum_lewat + r.belum_lewat, berjalan: a.berjalan + r.berjalan }),
      { total: 0, tepat: 0, terlambat: 0, belum_lewat: 0, berjalan: 0 },
    ),
  );
  const tidakTepat = await query(
    `SELECT s.id, s.program, s.status, s.skdr_kode, sp.nama AS skdr_nama, s.icd10_kode, s.terdeteksi_at, s.batas_lapor_at, s.dikirim_at, s.tenggat_jam,
            TIMESTAMPDIFF(MINUTE, s.batas_lapor_at, IF(${SQL_DILAPOR}, s.dikirim_at, NOW())) AS lewat_menit,
            p.no_rm, p.nama AS pasien_nama, p.nik, p.is_rahasia, u.nama AS unit_nama
       FROM surveilans_kasus s JOIN pasien p ON p.id = s.pasien_id
       LEFT JOIN kunjungan k ON k.id = s.kunjungan_id LEFT JOIN unit u ON u.id = k.unit_id
       LEFT JOIN skdr_penyakit sp ON sp.kode = s.skdr_kode
      WHERE ${w} AND ((${SQL_DILAPOR} AND s.dikirim_at > s.batas_lapor_at) OR (NOT ${SQL_DILAPOR} AND s.batas_lapor_at < NOW()))
      ORDER BY s.terdeteksi_at DESC LIMIT 500`,
    params,
  );
  return { periode: { dari, sampai }, baris, total, tidak_tepat: tidakTepat.map((r) => ({ ...r, lewat_menit: Number(r.lewat_menit) })) };
}

// ---- Ubah status ---------------------------------------------------------------------
function cekTransisi(dari, ke) {
  try {
    assertTransisi(dari, ke);
  } catch (err) {
    throw Conflict(err.message);
  }
}

/** Simpan isian formulir (hanya DRAFT/GAGAL; SIAP kembali ke DRAFT bila diubah). */
export async function simpanData(id, data) {
  const k = await getKasus(id);
  if (!['DRAFT', 'SIAP', 'GAGAL'].includes(k.status)) throw Conflict('Notifikasi yang sudah dilaporkan/diabaikan tidak bisa diubah');
  const bersih = { ...(k.data ?? {}), ...bersihkanData(k.program, data) };
  await query("UPDATE surveilans_kasus SET data = ?, status = IF(status = 'SIAP', 'DRAFT', status) WHERE id = ?", [JSON.stringify(bersih), id]);
  return getKasus(id);
}

/** DRAFT → SIAP (petugas memverifikasi isian lengkap & benar). */
export async function verifikasi(id, userId) {
  const k = await getKasus(id);
  cekTransisi(k.status, 'SIAP');
  const kurang = kurangWajib(k.program, k.data);
  if (kurang.length) throw BadRequest(`Lengkapi dulu: ${kurang.join(', ')}`);
  await query("UPDATE surveilans_kasus SET status = 'SIAP', diverifikasi_by = ?, diverifikasi_at = NOW(), pesan = NULL WHERE id = ?", [userId, id]);
  // SATUSEHAT use case TB/HIV (paket B2): notifikasi SITB/SIHA terverifikasi → fase PROGRAM.
  emitEvent('surveilans.diverifikasi', { kasusId: id, kunjunganId: k.kunjungan_id ?? null, program: k.program });
  return getKasus(id);
}

/** Tandai sudah diinput langsung di aplikasi resmi (SITB/SIHA/SKDR/MPDN web). */
export async function tandaiManual(id, { id_eksternal, catatan }, userId) {
  const k = await getKasus(id);
  cekTransisi(k.status, 'DILAPORKAN_MANUAL');
  if (k.status === 'DRAFT') {
    const kurang = kurangWajib(k.program, k.data);
    if (kurang.length) throw BadRequest(`Lengkapi dulu: ${kurang.join(', ')}`);
  }
  await query(
    `UPDATE surveilans_kasus SET status = 'DILAPORKAN_MANUAL', id_eksternal = ?, pesan = ?, dikirim_at = NOW(),
       diverifikasi_by = COALESCE(diverifikasi_by, ?), diverifikasi_at = COALESCE(diverifikasi_at, NOW()) WHERE id = ?`,
    [id_eksternal, catatan ?? null, userId, id],
  );
  return getKasus(id);
}

export async function abaikan(id, alasan) {
  const k = await getKasus(id);
  cekTransisi(k.status, 'DIABAIKAN');
  await query("UPDATE surveilans_kasus SET status = 'DIABAIKAN', pesan = ? WHERE id = ?", [alasan, id]);
  return getKasus(id);
}

export async function kembalikanDraft(id) {
  const k = await getKasus(id);
  cekTransisi(k.status, 'DRAFT');
  await query("UPDATE surveilans_kasus SET status = 'DRAFT', pesan = NULL, percobaan = 0, coba_lagi_at = NULL WHERE id = ?", [id]);
  return getKasus(id);
}

/**
 * Tenggat notifikasi manual: W1 → penyakit SKDR dari ICD-10 (pola master) atau kode SKDR di awal
 * isian "penyakit_skdr" (mis. "C — Suspek Dengue"); MPDN → 24 jam; program lain tanpa tenggat.
 */
async function tenggatManual(program, icd10Kode, data) {
  if (program === 'MPDN') return { ...TENGGAT_MPDN, skdrKode: null };
  if (program !== 'W1') return null;
  const penyakit = await daftarSkdr(false);
  let p = null;
  if (icd10Kode) {
    const hit = programDariDiagnosa(icd10Kode, penyakit.map((x) => ({ ...x, aktif: 1, segera: 1 }))).find((h) => h.program === 'W1');
    if (hit) p = penyakit.find((x) => x.kode === hit.skdr.kode) ?? null;
  }
  if (!p && data?.penyakit_skdr) {
    const kode = String(data.penyakit_skdr).trim().split(/[\s—-]/)[0].toUpperCase();
    p = penyakit.find((x) => x.kode === kode) ?? null;
  }
  return { ...tenggatPenyakit(p), skdrKode: p?.kode ?? null };
}

/** Buat notifikasi manual (kasus yang tidak terdeteksi otomatis, mis. diagnosis di luar pola). */
export async function buatManual({ program, pasien_id, kunjungan_id, icd10_kode, data, terdeteksi_at }, userId) {
  const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasien_id]);
  if (!p) throw NotFound('Pasien');
  if (kunjungan_id) {
    const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [kunjungan_id]);
    if (!k || Number(k.pasien_id) !== Number(pasien_id)) throw BadRequest('Kunjungan bukan milik pasien tersebut');
  }
  const bersih = bersihkanData(program, data ?? {});
  const t = await tenggatManual(program, icd10_kode, bersih);
  const deteksi = waktuDeteksi(terdeteksi_at);
  const r = await query(
    `INSERT INTO surveilans_kasus (program, pasien_id, kunjungan_id, icd10_kode, skdr_kode, pemicu, kunci, data,
       terdeteksi_at, tenggat_jam, dasar_tenggat, batas_lapor_at, created_by)
     VALUES (?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ${t ? '? + INTERVAL ? HOUR' : 'NULL'}, ?)`,
    [program, pasien_id, kunjungan_id ?? null, icd10_kode ?? null, t?.skdrKode ?? null, `M-${Date.now()}`, JSON.stringify(bersih), deteksi,
      t?.jam ?? null, t?.dasar ?? null, ...(t ? [deteksi, t.jam] : []), userId],
  );
  return getKasus(r.insertId);
}

/**
 * Kirim satu notifikasi lewat adapter (status SIAP/GAGAL).
 * Berhasil → TERKIRIM (+ id eksternal). Gagal → GAGAL + jadwal coba ulang (backoff).
 */
export async function kirimKasus(id, { penggunaId } = {}) {
  const k = await getKasus(id);
  if (!['SIAP', 'GAGAL'].includes(k.status)) throw Conflict('Hanya notifikasi berstatus Siap/Gagal yang bisa dikirim');
  const kode = KODE_INTEGRASI[k.program];
  const cfg = await getIntegrasi(kode);
  if (!cfg.aktif) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Integrasi belum aktif — input di aplikasi resmi lalu klik "Tandai dilaporkan manual"');
  // Klaim atomik: hanya satu pengirim (klik petugas / worker) yang memanggil aplikasi program.
  const klaim = await query("UPDATE surveilans_kasus SET status = 'PROSES' WHERE id = ? AND status IN ('SIAP','GAGAL') AND percobaan = ?", [id, k.percobaan]);
  if (!klaim.affectedRows) throw Conflict('Notifikasi sedang diproses / sudah berubah — muat ulang');
  const pasien = await queryOne('SELECT no_rm, nik, nama, jenis_kelamin, tanggal_lahir, alamat, kelurahan_kode, no_hp FROM pasien WHERE id = ?', [k.pasien_id]);
  const payload = payloadKasus(k, pasien, await rsInfo());
  try {
    const { idEksternal } = await kirimProgram(kode, payload, {
      cfg,
      path: k.program === 'W1' ? cfg.konfigurasi.path_w1 || cfg.konfigurasi.path_kirim : undefined,
      ringkas: { program: k.program, id_lokal: k.id, icd: k.icd10_kode },
      penggunaId,
    });
    await query("UPDATE surveilans_kasus SET status = 'TERKIRIM', id_eksternal = ?, dikirim_at = NOW(), pesan = NULL, percobaan = percobaan + 1, coba_lagi_at = NULL WHERE id = ?", [idEksternal, id]);
  } catch (err) {
    const n = Number(k.percobaan) + 1;
    // Penolakan data (4xx) tidak dicoba ulang otomatis — petugas memperbaiki lalu kirim ulang.
    const ulang = !err.permanen && n < MAKS_PERCOBAAN;
    await query("UPDATE surveilans_kasus SET status = 'GAGAL', pesan = ?, percobaan = ?, coba_lagi_at = IF(?, NOW() + INTERVAL ? MINUTE, NULL) WHERE id = ?", [
      String(err.message).slice(0, 500),
      n,
      ulang ? 1 : 0,
      jedaCobaUlang(n),
      id,
    ]);
  }
  return getKasus(id);
}

/**
 * Pulihkan baris PROSES yang macet (proses mati di tengah pengiriman). Status kiriman tidak
 * diketahui → GAGAL TANPA coba ulang otomatis agar tidak tercipta notifikasi ganda; petugas
 * memeriksa aplikasi program lalu "Kirim" ulang atau "Dilaporkan manual".
 */
export async function pulihkanMacet(menit = 15) {
  const pesan = 'Pengiriman terhenti di tengah proses — periksa aplikasi program sebelum mengirim ulang';
  const a = await query("UPDATE surveilans_kasus SET status = 'GAGAL', pesan = ?, coba_lagi_at = NULL WHERE status = 'PROSES' AND updated_at < NOW() - INTERVAL ? MINUTE", [pesan, menit]);
  const b = await query("UPDATE skdr_laporan SET status = 'GAGAL', pesan = ? WHERE status = 'PROSES' AND updated_at < NOW() - INTERVAL ? MINUTE", [pesan, menit]);
  return a.affectedRows + b.affectedRows;
}

// ---- SKDR mingguan --------------------------------------------------------------
export async function awalMinggu() {
  const cfg = await getIntegrasi('SKDR');
  return String(cfg.konfigurasi.awal_minggu ?? 'SENIN').toUpperCase() === 'MINGGU' ? 'MINGGU' : 'SENIN';
}

/** Hitung (atau hitung ulang selama DRAFT) rekap W2 satu minggu. */
export async function susunSkdr(tahun, minggu) {
  const awal = await awalMinggu();
  let r;
  try {
    r = rentangMinggu(tahun, minggu, awal);
  } catch (err) {
    throw BadRequest(err.message);
  }
  const ada = await queryOne('SELECT * FROM skdr_laporan WHERE tahun = ? AND minggu = ?', [tahun, minggu]);
  if (ada && ada.status !== 'DRAFT') throw Conflict('Laporan minggu ini sudah final — tidak dihitung ulang');
  const dari = `${r.tanggal_awal} 00:00:00`;
  const sampai = `${r.tanggal_akhir} 23:59:59`;
  // Kasus BARU saja (SKDR menghitung kasus baru per minggu), kunjungan tidak batal.
  const rows = await query(
    `SELECT d.kunjungan_id, d.icd10_kode FROM diagnosa d JOIN kunjungan k ON k.id = d.kunjungan_id
      WHERE k.waktu_daftar BETWEEN ? AND ? AND k.status <> 'BATAL' AND d.kasus = 'BARU' ORDER BY d.kunjungan_id, d.id`,
    [dari, sampai],
  );
  const penyakit = await daftarSkdr();
  const data = rekapSkdr(rows, penyakit);
  const tot = await queryOne("SELECT COUNT(*) AS n FROM kunjungan WHERE waktu_daftar BETWEEN ? AND ? AND status <> 'BATAL'", [dari, sampai]);
  await query(
    `INSERT INTO skdr_laporan (tahun, minggu, tanggal_awal, tanggal_akhir, data, total_kunjungan) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE tanggal_awal = VALUES(tanggal_awal), tanggal_akhir = VALUES(tanggal_akhir), data = VALUES(data), total_kunjungan = VALUES(total_kunjungan)`,
    [tahun, minggu, r.tanggal_awal, r.tanggal_akhir, JSON.stringify(data), Number(tot.n)],
  );
  return getSkdr(tahun, minggu);
}

export async function getSkdr(tahun, minggu) {
  const lap = await queryOne('SELECT l.*, u.nama AS difinalkan_nama FROM skdr_laporan l LEFT JOIN pengguna u ON u.id = l.difinalkan_by WHERE l.tahun = ? AND l.minggu = ?', [tahun, minggu]);
  if (!lap) throw NotFound('Laporan SKDR minggu tersebut');
  return { ...lap, penyakit: await daftarSkdr(false) };
}

export async function getSkdrById(id) {
  const lap = await queryOne('SELECT tahun, minggu FROM skdr_laporan WHERE id = ?', [id]);
  if (!lap) throw NotFound('Laporan SKDR');
  return getSkdr(lap.tahun, lap.minggu);
}

export const listSkdr = (tahun) => query('SELECT id, tahun, minggu, tanggal_awal, tanggal_akhir, status, total_kunjungan, dikirim_at, pesan FROM skdr_laporan WHERE tahun = ? ORDER BY minggu DESC', [tahun]);

/** Koreksi angka oleh petugas surveilans (mis. kasus klinis tanpa kode ICD) — hanya DRAFT. */
export async function koreksiSkdr(tahun, minggu, kasus) {
  const lap = await getSkdr(tahun, minggu);
  if (lap.status !== 'DRAFT') throw Conflict('Laporan sudah final');
  const data = { ...(lap.data ?? {}) };
  for (const [kode, n] of Object.entries(kasus)) {
    if (!lap.penyakit.some((p) => p.kode === kode)) continue;
    data[kode] = { ...(data[kode] ?? { rincian: {} }), kasus: Math.max(0, Math.trunc(Number(n) || 0)), dikoreksi: true };
  }
  await query('UPDATE skdr_laporan SET data = ? WHERE id = ?', [JSON.stringify(data), lap.id]);
  return getSkdr(tahun, minggu);
}

export async function finalSkdr(tahun, minggu, userId) {
  const lap = await getSkdr(tahun, minggu);
  if (lap.status !== 'DRAFT') throw Conflict('Laporan sudah final');
  if (String(lap.tanggal_akhir).slice(0, 10) >= formatDate()) throw BadRequest('Minggu berjalan belum selesai — finalkan setelah minggu berakhir');
  await query("UPDATE skdr_laporan SET status = 'FINAL', difinalkan_by = ?, difinalkan_at = NOW() WHERE id = ?", [userId, lap.id]);
  return getSkdr(tahun, minggu);
}

export async function manualSkdr(tahun, minggu, catatan) {
  const lap = await getSkdr(tahun, minggu);
  if (!['FINAL', 'GAGAL'].includes(lap.status)) throw Conflict('Finalkan laporan terlebih dahulu');
  await query("UPDATE skdr_laporan SET status = 'DILAPORKAN_MANUAL', dikirim_at = NOW(), pesan = ? WHERE id = ?", [catatan ?? null, lap.id]);
  return getSkdr(tahun, minggu);
}

export async function kirimSkdr(tahun, minggu, { penggunaId } = {}) {
  const lap = await getSkdr(tahun, minggu);
  if (!['FINAL', 'GAGAL'].includes(lap.status)) throw Conflict('Finalkan laporan terlebih dahulu');
  const cfg = await getIntegrasi('SKDR');
  if (!cfg.aktif) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Integrasi SKDR belum aktif — input di aplikasi SKDR lalu klik "Tandai dilaporkan manual"');
  const rs = await rsInfo();
  const payload = payloadSkdr(lap, lap.penyakit.filter((p) => p.aktif), { ...rs, kode_unit: cfg.konfigurasi.username || null });
  const klaim = await query("UPDATE skdr_laporan SET status = 'PROSES' WHERE id = ? AND status IN ('FINAL','GAGAL')", [lap.id]);
  if (!klaim.affectedRows) throw Conflict('Laporan sedang dikirim / sudah berubah — muat ulang');
  try {
    await kirimProgram('SKDR', payload, { cfg, ringkas: { jenis: 'W2', tahun, minggu }, penggunaId });
    await query("UPDATE skdr_laporan SET status = 'TERKIRIM', dikirim_at = NOW(), pesan = NULL, percobaan = percobaan + 1 WHERE id = ?", [lap.id]);
  } catch (err) {
    await query("UPDATE skdr_laporan SET status = 'GAGAL', pesan = ?, percobaan = percobaan + 1 WHERE id = ?", [String(err.message).slice(0, 500), lap.id]);
  }
  return getSkdr(tahun, minggu);
}

// ---- Worker -----------------------------------------------------------------------
/** Coba ulang kiriman yang jatuh tempo (hanya bila integrasinya aktif). */
export async function runWorkerOnce(limit = 20) {
  await pulihkanMacet();
  const rows = await query(
    `SELECT id, program FROM surveilans_kasus
      WHERE (status = 'GAGAL' AND coba_lagi_at IS NOT NULL AND coba_lagi_at <= NOW() AND percobaan < ?)
         OR (status = 'SIAP' AND percobaan = 0)
      ORDER BY id LIMIT ?`,
    [MAKS_PERCOBAAN, limit],
  );
  let diproses = 0;
  for (const r of rows) {
    const cfg = await getIntegrasi(KODE_INTEGRASI[r.program]);
    if (!cfg.aktif) continue;
    await kirimKasus(r.id).catch((err) => console.error('[surveilans]', err.message));
    diproses++;
  }
  // Draf W2 minggu lalu disiapkan otomatis (petugas tinggal meninjau & memfinalkan).
  const lalu = mingguEpid(formatDate(new Date(Date.now() - 7 * 86_400_000)), await awalMinggu());
  const ada = await queryOne('SELECT id FROM skdr_laporan WHERE tahun = ? AND minggu = ?', [lalu.tahun, lalu.minggu]);
  if (!ada) await susunSkdr(lalu.tahun, lalu.minggu).catch((err) => console.error('[skdr]', err.message));
  return { diproses };
}
