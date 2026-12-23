/**
 * DETEKSI POTENSI KECURANGAN (FRAUD) JKN INTERNAL RS — ANALISIS-GAP-2026-NOV N2-07 (migrasi 673–674).
 *
 * Dasar: Permenkes 36/2015 jo. Permenkes 16/2019 — FKRTL membentuk Tim Pencegahan Kecurangan JKN yang
 * melakukan deteksi dini potensi kecurangan berdasarkan data klaim, menerima pengaduan, investigasi,
 * dan melaporkan kepada pimpinan. Jenis kecurangan oleh pemberi pelayanan di FKRTL (Ps. 3 ayat 3)
 * dipetakan pada JENIS_FRAUD di bawah.
 *
 * ANALITIK = INDIKATOR, BUKAN BUKTI. Setiap pola harus dikonfirmasi lewat audit medis/koding.
 *  - Severity III per DPJP / koder: proporsi dibandingkan rerata RS (uji z proporsi; ambang & jumlah
 *    minimal klaim dapat diatur di pengaturan klaim_lanjut.fraud).
 *  - Indikasi upcoding: koder menambah diagnosis yang tidak tercatat di RME pada klaim severity II/III.
 *  - Readmisi ≤ N hari (rawat inap pasien sama; diagnosis utama sama ditandai).
 *  - Fragmentasi episode: RJ pasien sama di unit sama ≤ N hari; RI pulang lalu masuk lagi ≤ 1 hari.
 *  - CPPT tersalin identik: isi SOAP identik (≥ N karakter) oleh penulis yang sama pada ≥ 2 pasien berbeda.
 * Data pasien ditampilkan minimal (No. RM & No. registrasi, tanpa nama) — prinsip minimisasi data.
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextNumber } from '../../core/numbering.js';
import { formatDate } from '../../utils/date.js';
import { getPengaturanLanjut } from './pengaturan-lanjut.js';

export const JENIS_FRAUD = {
  UPCODING: 'Penulisan kode diagnosis berlebihan (upcoding)',
  CLONING: 'Penjiplakan klaim / rekam medis dari pasien lain (cloning)',
  PHANTOM_BILLING: 'Klaim palsu (phantom billing)',
  INFLATED_BILLS: 'Penggelembungan tagihan obat & alkes (inflated bills)',
  UNBUNDLING: 'Pemecahan episode pelayanan (services unbundling / fragmentation)',
  SELF_REFERRAL: 'Rujukan semu (self-referral)',
  REPEAT_BILLING: 'Tagihan berulang (repeat billing)',
  PROLONGED_LOS: 'Memperpanjang lama perawatan (prolonged LOS)',
  ROOM_CHARGE: 'Memanipulasi kelas perawatan (type of room charge)',
  CANCELLED_SERVICES: 'Membatalkan tindakan wajib (cancelled services)',
  NO_MEDICAL_VALUE: 'Tindakan yang tidak perlu (no medical value)',
  STANDARD_OF_CARE: 'Penyimpangan standar pelayanan (standard of care)',
  UNNECESSARY_TREATMENT: 'Pengobatan yang tidak perlu (unnecessary treatment)',
  VENTILATOR: 'Menambah lama penggunaan ventilator',
  PHANTOM_VISIT: 'Tidak melakukan visitasi yang seharusnya (phantom visit)',
  PHANTOM_PROCEDURE: 'Tidak melakukan prosedur yang seharusnya (phantom procedure)',
  READMISI: 'Admisi berulang (readmisi)',
  LAINNYA: 'Lainnya',
};
export const STATUS_KASUS = ['DUGAAN', 'INVESTIGASI', 'TERBUKTI', 'TIDAK_TERBUKTI', 'DITUTUP'];
export const TRANSISI_KASUS = {
  DUGAAN: ['INVESTIGASI', 'TIDAK_TERBUKTI', 'DITUTUP'],
  INVESTIGASI: ['TERBUKTI', 'TIDAK_TERBUKTI', 'DITUTUP'],
  TERBUKTI: ['DITUTUP'],
  TIDAK_TERBUKTI: ['DITUTUP'],
  DITUTUP: [],
};
export const TINDAKAN = ['KLARIFIKASI', 'AUDIT_MEDIS', 'AUDIT_KODING', 'PEMBINAAN', 'KOREKSI_KLAIM', 'PENGEMBALIAN', 'LAPOR_DIREKTUR', 'SANKSI', 'LAINNYA'];

/** Uji z satu proporsi terhadap proporsi acuan (RS). */
export function zProporsi(x, n, p0) {
  if (!n || p0 <= 0 || p0 >= 1) return 0;
  return Math.round((((x / n) - p0) / Math.sqrt((p0 * (1 - p0)) / n)) * 100) / 100;
}

/** Tandai kelompok (DPJP/koder) yang proporsi severity III-nya menonjol. */
export function nilaiKelompok(rows, { min_klaim, ambang_z }) {
  const n = rows.reduce((a, r) => a + Number(r.n), 0);
  const x = rows.reduce((a, r) => a + Number(r.sev3), 0);
  const p0 = n ? x / n : 0;
  return {
    rerata_rs: Math.round(p0 * 10000) / 10000,
    rows: rows
      .map((r) => {
        const nn = Number(r.n);
        const z = zProporsi(Number(r.sev3), nn, p0);
        return { ...r, n: nn, sev3: Number(r.sev3), proporsi_sev3: nn ? Math.round((Number(r.sev3) / nn) * 10000) / 10000 : 0, z, menonjol: nn >= min_klaim && z >= ambang_z };
      })
      .sort((a, b) => Number(b.menonjol) - Number(a.menonjol) || b.z - a.z),
  };
}

/**
 * Analitik pola untuk periode pulang [dari, sampai].
 */
export async function analitik({ dari, sampai }) {
  const { fraud: cfg } = await getPengaturanLanjut();
  const P = [dari, sampai];
  const periode = 'k.waktu_selesai >= ? AND k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)';
  const [perDpjp, perKoder, kandidatUpcoding, readmisi, fragRj, fragRi, cppt] = await Promise.all([
    query(
      `SELECT k.dokter_id AS id, COALESCE(n.nama, '(tanpa DPJP)') AS nama, COUNT(*) AS n, SUM(kl.severity = 'III') AS sev3,
              AVG(kl.tarif_klaim) AS rerata_tarif, AVG(IF(k.jenis = 'RI', DATEDIFF(k.waktu_selesai, k.waktu_daftar), NULL)) AS rerata_los
         FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id LEFT JOIN nakes n ON n.id = k.dokter_id
        WHERE ${periode} AND kl.severity IS NOT NULL GROUP BY k.dokter_id, n.nama`,
      P,
    ),
    query(
      `SELECT kl.coder_id AS id, COALESCE(u.nama, '(koding dari RME)') AS nama, COUNT(*) AS n, SUM(kl.severity = 'III') AS sev3, AVG(kl.tarif_klaim) AS rerata_tarif
         FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id LEFT JOIN pengguna u ON u.id = kl.coder_id
        WHERE ${periode} AND kl.severity IS NOT NULL GROUP BY kl.coder_id, u.nama`,
      P,
    ),
    query(
      `SELECT kl.kunjungan_id, kl.koding, kl.severity, kl.kode_grup, kl.tarif_klaim, kl.coder_id, u.nama AS koder_nama, k.no_registrasi, p.no_rm,
              (SELECT GROUP_CONCAT(d.icd10_kode) FROM diagnosa d WHERE d.kunjungan_id = k.id) AS dx_rme
         FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id JOIN pasien p ON p.id = k.pasien_id LEFT JOIN pengguna u ON u.id = kl.coder_id
        WHERE ${periode} AND kl.koding IS NOT NULL AND kl.severity IN ('II','III')`,
      P,
    ),
    query(
      `SELECT k.id AS kunjungan_id, k.no_registrasi, p.no_rm, k.waktu_daftar, sebelum.id AS sebelum_id, sebelum.no_registrasi AS sebelum_no_registrasi,
              sebelum.waktu_selesai AS sebelum_pulang, DATEDIFF(k.waktu_daftar, sebelum.waktu_selesai) AS jeda_hari, n.nama AS dpjp_nama,
              (SELECT d.icd10_kode FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' LIMIT 1) AS dx,
              (SELECT d.icd10_kode FROM diagnosa d WHERE d.kunjungan_id = sebelum.id AND d.tipe = 'PRIMER' LIMIT 1) AS dx_sebelum
         FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id AND pj.jenis = 'BPJS' JOIN pasien p ON p.id = k.pasien_id
         LEFT JOIN nakes n ON n.id = k.dokter_id
         JOIN kunjungan sebelum ON sebelum.pasien_id = k.pasien_id AND sebelum.id <> k.id AND sebelum.jenis = 'RI' AND sebelum.status = 'SELESAI'
              AND sebelum.waktu_selesai <= k.waktu_daftar AND sebelum.waktu_selesai >= DATE_SUB(k.waktu_daftar, INTERVAL ? DAY)
        WHERE k.jenis = 'RI' AND k.status = 'SELESAI' AND ${periode}
        ORDER BY k.waktu_daftar LIMIT 500`,
      [cfg.readmisi_hari, ...P],
    ),
    query(
      `SELECT k.pasien_id, p.no_rm, k.unit_id, u.nama AS unit_nama, COUNT(*) AS n, GROUP_CONCAT(k.no_registrasi ORDER BY k.waktu_daftar) AS kunjungan,
              MIN(k.waktu_daftar) AS pertama, MAX(k.waktu_daftar) AS terakhir
         FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id AND pj.jenis = 'BPJS' JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id
        WHERE k.jenis = 'RJ' AND k.status = 'SELESAI' AND k.no_sep IS NOT NULL AND ${periode}
          AND EXISTS (SELECT 1 FROM kunjungan k2 WHERE k2.pasien_id = k.pasien_id AND k2.unit_id = k.unit_id AND k2.id <> k.id AND k2.jenis = 'RJ'
                       AND k2.no_sep IS NOT NULL AND k2.status = 'SELESAI' AND ABS(DATEDIFF(k2.waktu_daftar, k.waktu_daftar)) <= ?)
        GROUP BY k.pasien_id, p.no_rm, k.unit_id, u.nama HAVING COUNT(*) >= 2 ORDER BY n DESC LIMIT 200`,
      [...P, cfg.fragmentasi_hari],
    ),
    query(
      `SELECT k.id AS kunjungan_id, k.no_registrasi, p.no_rm, k.waktu_daftar, sebelum.no_registrasi AS sebelum_no_registrasi, sebelum.waktu_selesai AS sebelum_pulang,
              TIMESTAMPDIFF(HOUR, sebelum.waktu_selesai, k.waktu_daftar) AS jeda_jam
         FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id AND pj.jenis = 'BPJS' JOIN pasien p ON p.id = k.pasien_id
         JOIN kunjungan sebelum ON sebelum.pasien_id = k.pasien_id AND sebelum.id <> k.id AND sebelum.jenis = 'RI' AND sebelum.status = 'SELESAI'
              AND sebelum.waktu_selesai <= k.waktu_daftar AND TIMESTAMPDIFF(HOUR, sebelum.waktu_selesai, k.waktu_daftar) <= 24
        WHERE k.jenis = 'RI' AND k.status = 'SELESAI' AND ${periode} ORDER BY k.waktu_daftar LIMIT 200`,
      P,
    ),
    query(
      `SELECT c.penulis_id, n.nama AS penulis_nama, c.profesi, SHA2(CONCAT_WS('|', c.subjective, c.objective, c.assessment, c.plan), 256) AS sidik,
              COUNT(*) AS n_catatan, COUNT(DISTINCT k.pasien_id) AS n_pasien, GROUP_CONCAT(DISTINCT k.no_registrasi ORDER BY k.no_registrasi SEPARATOR ', ') AS kunjungan,
              LEFT(CONCAT_WS(' | ', c.subjective, c.objective, c.assessment, c.plan), 160) AS cuplikan
         FROM cppt c JOIN kunjungan k ON k.id = c.kunjungan_id JOIN penjamin pj ON pj.id = k.penjamin_id AND pj.jenis = 'BPJS' LEFT JOIN nakes n ON n.id = c.penulis_id
        WHERE c.deleted_at IS NULL AND ${periode} AND CHAR_LENGTH(CONCAT_WS('', c.subjective, c.objective, c.assessment, c.plan)) >= ?
        GROUP BY c.penulis_id, n.nama, c.profesi, sidik HAVING COUNT(DISTINCT k.pasien_id) >= 2 ORDER BY n_pasien DESC, n_catatan DESC LIMIT 100`,
      [...P, cfg.cppt_min_karakter],
    ),
  ]);

  const upcoding = [];
  for (const r of kandidatUpcoding) {
    const koding = typeof r.koding === 'string' ? JSON.parse(r.koding) : r.koding;
    const rme = new Set(String(r.dx_rme ?? '').split(',').filter(Boolean).map((x) => x.toUpperCase()));
    const tambahan = (koding?.diagnosa ?? []).map((d) => String(d.kode).toUpperCase()).filter((x) => !rme.has(x));
    if (tambahan.length) upcoding.push({ kunjungan_id: r.kunjungan_id, no_registrasi: r.no_registrasi, no_rm: r.no_rm, kode_grup: r.kode_grup, severity: r.severity, tarif_klaim: r.tarif_klaim, koder_id: r.coder_id, koder_nama: r.koder_nama, diagnosis_tambahan: tambahan, diagnosis_rme: [...rme] });
  }
  const dpjp = nilaiKelompok(perDpjp.map((r) => ({ ...r, rerata_tarif: Math.round(Number(r.rerata_tarif ?? 0)), rerata_los: r.rerata_los == null ? null : Math.round(Number(r.rerata_los) * 10) / 10 })), cfg);
  const koder = nilaiKelompok(perKoder.map((r) => ({ ...r, rerata_tarif: Math.round(Number(r.rerata_tarif ?? 0)), upcoding: upcoding.filter((u) => u.koder_id === r.id).length })), cfg);
  const readm = readmisi.map((r) => ({ ...r, jeda_hari: Number(r.jeda_hari), diagnosis_sama: Boolean(r.dx && r.dx_sebelum && String(r.dx).slice(0, 3) === String(r.dx_sebelum).slice(0, 3)) }));
  return {
    periode: { dari, sampai },
    pengaturan: cfg,
    ringkas: {
      dpjp_menonjol: dpjp.rows.filter((r) => r.menonjol).length,
      koder_menonjol: koder.rows.filter((r) => r.menonjol).length,
      upcoding: upcoding.length,
      readmisi: readm.length,
      readmisi_diagnosis_sama: readm.filter((r) => r.diagnosis_sama).length,
      fragmentasi_rj: fragRj.length,
      fragmentasi_ri: fragRi.length,
      cppt_identik: cppt.length,
    },
    dpjp,
    koder,
    upcoding: upcoding.slice(0, 200),
    readmisi: readm,
    fragmentasi: { rj: fragRj.map((r) => ({ ...r, n: Number(r.n) })), ri: fragRi.map((r) => ({ ...r, jeda_jam: Number(r.jeda_jam) })) },
    cppt_identik: cppt.map((r) => ({ ...r, n_catatan: Number(r.n_catatan), n_pasien: Number(r.n_pasien) })),
  };
}

// =============================================================================
// Register kasus dugaan
// =============================================================================
const SELECT_KASUS = `
  SELECT f.*, n.nama AS terlapor_nakes_nama, pu.nama AS terlapor_pengguna_nama, un.nama AS terlapor_unit_nama,
         k.no_registrasi, p.no_rm, cb.nama AS pembuat_nama
    FROM klaim_fraud_kasus f LEFT JOIN nakes n ON n.id = f.terlapor_nakes_id LEFT JOIN pengguna pu ON pu.id = f.terlapor_pengguna_id
    LEFT JOIN unit un ON un.id = f.terlapor_unit_id LEFT JOIN kunjungan k ON k.id = f.kunjungan_id LEFT JOIN pasien p ON p.id = k.pasien_id
    LEFT JOIN pengguna cb ON cb.id = f.created_by`;

export async function daftarKasus({ status, jenis, tahun, q, page = 1, limit = 50 }) {
  const where = [];
  const params = [];
  if (status) {
    where.push('f.status = ?');
    params.push(status);
  }
  if (jenis) {
    where.push('f.jenis = ?');
    params.push(jenis);
  }
  if (tahun) {
    where.push('YEAR(f.tgl_temuan) = ?');
    params.push(tahun);
  }
  if (q) {
    where.push('(f.no_kasus LIKE ? OR f.uraian LIKE ? OR k.no_registrasi LIKE ?)');
    const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const lim = Math.min(200, Math.max(1, Number(limit) || 50));
  const off = (Math.max(1, Number(page) || 1) - 1) * lim;
  const [rows, c] = await Promise.all([
    query(`${SELECT_KASUS} ${w} ORDER BY f.tgl_temuan DESC, f.id DESC LIMIT ? OFFSET ?`, [...params, lim, off]),
    queryOne(`SELECT COUNT(*) AS total FROM klaim_fraud_kasus f LEFT JOIN kunjungan k ON k.id = f.kunjungan_id ${w}`, params),
  ]);
  return { rows, meta: { page: Number(page) || 1, limit: lim, total: c.total, totalPages: Math.max(1, Math.ceil(c.total / lim)) } };
}

export async function detailKasus(id) {
  const f = await queryOne(`${SELECT_KASUS} WHERE f.id = ?`, [id]);
  if (!f) throw NotFound('Kasus');
  const tindak = await query('SELECT t.*, u.nama AS pengguna_nama FROM klaim_fraud_tindak_lanjut t LEFT JOIN pengguna u ON u.id = t.pengguna_id WHERE t.kasus_id = ? ORDER BY t.tanggal, t.id', [id]);
  return { ...f, tindak_lanjut: tindak };
}

async function cekRujukan(conn, d) {
  if (d.kunjungan_id && !(await queryOne('SELECT id FROM kunjungan WHERE id = ?', [d.kunjungan_id], conn))) throw BadRequest('Kunjungan tidak ditemukan');
  if (d.terlapor_nakes_id && !(await queryOne('SELECT id FROM nakes WHERE id = ?', [d.terlapor_nakes_id], conn))) throw BadRequest('Nakes terlapor tidak ditemukan');
  if (d.terlapor_pengguna_id && !(await queryOne('SELECT id FROM pengguna WHERE id = ?', [d.terlapor_pengguna_id], conn))) throw BadRequest('Pengguna terlapor tidak ditemukan');
  if (d.terlapor_unit_id && !(await queryOne('SELECT id FROM unit WHERE id = ?', [d.terlapor_unit_id], conn))) throw BadRequest('Unit terlapor tidak ditemukan');
}

export async function buatKasus(conn, d, userId) {
  if (d.tgl_temuan > formatDate()) throw BadRequest('Tanggal temuan tidak boleh melebihi hari ini');
  await cekRujukan(conn, d);
  const th = d.tgl_temuan.slice(0, 4);
  const no = `PK-${th}-${String(await nextNumber(conn, `klaim_fraud_${th}`)).padStart(4, '0')}`;
  const r = await query(
    `INSERT INTO klaim_fraud_kasus (no_kasus, tgl_temuan, sumber, jenis, kunjungan_id, terlapor_tipe, terlapor_nakes_id, terlapor_pengguna_id, terlapor_unit_id, uraian, indikator, nilai_potensi, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [no, d.tgl_temuan, d.sumber, d.jenis, d.kunjungan_id ?? null, d.terlapor_tipe, d.terlapor_nakes_id ?? null, d.terlapor_pengguna_id ?? null, d.terlapor_unit_id ?? null, d.uraian, d.indikator ? JSON.stringify(d.indikator) : null, d.nilai_potensi ?? null, userId, userId],
    conn,
  );
  return { id: r.insertId, no_kasus: no };
}

export async function ubahKasus(conn, id, d, userId) {
  const f = await queryOne('SELECT * FROM klaim_fraud_kasus WHERE id = ? FOR UPDATE', [id], conn);
  if (!f) throw NotFound('Kasus');
  if (f.status === 'DITUTUP') throw Conflict('Kasus sudah ditutup');
  if (d.status && d.status !== f.status) {
    if (!TRANSISI_KASUS[f.status].includes(d.status)) throw Conflict(`Status kasus tidak bisa diubah dari ${f.status} ke ${d.status}`);
    const kesimpulan = d.kesimpulan !== undefined ? d.kesimpulan : f.kesimpulan;
    if (['TERBUKTI', 'TIDAK_TERBUKTI'].includes(d.status) && !String(kesimpulan ?? '').trim()) throw BadRequest('Kesimpulan wajib diisi sebelum kasus dinyatakan terbukti / tidak terbukti');
  }
  if (d.tgl_temuan && d.tgl_temuan > formatDate()) throw BadRequest('Tanggal temuan tidak boleh melebihi hari ini');
  await cekRujukan(conn, d);
  const IZIN = ['tgl_temuan', 'sumber', 'jenis', 'kunjungan_id', 'terlapor_tipe', 'terlapor_nakes_id', 'terlapor_pengguna_id', 'terlapor_unit_id', 'uraian', 'nilai_potensi', 'status', 'kesimpulan', 'rekomendasi', 'nilai_pengembalian'];
  const kolom = Object.entries(d).filter(([k, v]) => v !== undefined && IZIN.includes(k));
  if (!kolom.length) throw BadRequest('Tidak ada perubahan');
  const tutup = d.status === 'DITUTUP' ? ', ditutup_at = NOW()' : '';
  await query(`UPDATE klaim_fraud_kasus SET ${kolom.map(([k]) => `${k} = ?`).join(', ')}, updated_by = ?${tutup} WHERE id = ?`, [...kolom.map(([, v]) => v), userId, id], conn);
  if (d.status && d.status !== f.status) {
    await query('INSERT INTO klaim_fraud_tindak_lanjut (kasus_id, tanggal, tindakan, catatan, pengguna_id) VALUES (?, CURDATE(), ?, ?, ?)', [id, 'LAINNYA', `Status: ${f.status} → ${d.status}`, userId], conn);
  }
}

export async function tambahTindakLanjut(conn, id, d, userId) {
  const f = await queryOne('SELECT id, status, tgl_temuan FROM klaim_fraud_kasus WHERE id = ? FOR UPDATE', [id], conn);
  if (!f) throw NotFound('Kasus');
  if (f.status === 'DITUTUP') throw Conflict('Kasus sudah ditutup');
  if (d.tanggal > formatDate()) throw BadRequest('Tanggal tindak lanjut tidak boleh melebihi hari ini');
  if (d.tanggal < String(f.tgl_temuan).slice(0, 10)) throw BadRequest('Tanggal tindak lanjut tidak boleh sebelum tanggal temuan');
  const r = await query('INSERT INTO klaim_fraud_tindak_lanjut (kasus_id, tanggal, tindakan, catatan, pengguna_id) VALUES (?, ?, ?, ?, ?)', [id, d.tanggal, d.tindakan, d.catatan, userId], conn);
  return r.insertId;
}

/** Laporan tahunan Tim PK (rekap jenis × status, nilai potensi & pengembalian, per bulan). */
export async function laporan(tahun) {
  const [perJenis, perBulan, total] = await Promise.all([
    query(
      `SELECT jenis, COUNT(*) AS n, SUM(status = 'DUGAAN') AS dugaan, SUM(status = 'INVESTIGASI') AS investigasi, SUM(status = 'TERBUKTI') AS terbukti,
              SUM(status = 'TIDAK_TERBUKTI') AS tidak_terbukti, SUM(status = 'DITUTUP') AS ditutup,
              SUM(COALESCE(nilai_potensi, 0)) AS nilai_potensi, SUM(COALESCE(nilai_pengembalian, 0)) AS nilai_pengembalian
         FROM klaim_fraud_kasus WHERE YEAR(tgl_temuan) = ? GROUP BY jenis ORDER BY n DESC`,
      [tahun],
    ),
    query('SELECT MONTH(tgl_temuan) AS bulan, COUNT(*) AS n FROM klaim_fraud_kasus WHERE YEAR(tgl_temuan) = ? GROUP BY MONTH(tgl_temuan) ORDER BY bulan', [tahun]),
    queryOne(
      `SELECT COUNT(*) AS n, SUM(status = 'TERBUKTI') AS terbukti, SUM(COALESCE(nilai_potensi, 0)) AS nilai_potensi, SUM(COALESCE(nilai_pengembalian, 0)) AS nilai_pengembalian,
              (SELECT COUNT(*) FROM klaim_fraud_tindak_lanjut t JOIN klaim_fraud_kasus f2 ON f2.id = t.kasus_id WHERE YEAR(f2.tgl_temuan) = ?) AS tindak_lanjut
         FROM klaim_fraud_kasus WHERE YEAR(tgl_temuan) = ?`,
      [tahun, tahun],
    ),
  ]);
  const num = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === 'jenis' ? v : Number(v ?? 0)]));
  return {
    tahun,
    total: num(total),
    per_jenis: perJenis.map((r) => ({ ...num(r), label: JENIS_FRAUD[r.jenis] ?? r.jenis })),
    per_bulan: Array.from({ length: 12 }, (_, i) => ({ bulan: i + 1, n: Number(perBulan.find((r) => Number(r.bulan) === i + 1)?.n ?? 0) })),
  };
}
