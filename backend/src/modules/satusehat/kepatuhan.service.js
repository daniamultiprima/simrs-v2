/**
 * LAYANAN DASHBOARD KEPATUHAN 5 MODUL SATUSEHAT (N1-05) & PASIEN TANPA NIK (N2-13).
 * Logika murni ada di kepatuhan.js & builders/identitas.js.
 */
import { query, queryOne } from '../../db/pool.js';
import { likeParam } from '../../core/http.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { NotFound } from '../../core/errors.js';
import { klasifikasiIdentitas, KATEGORI_IDENTITAS } from './builders/identitas.js';
import { MODUL, MODUL_FASE, persen, statusModul, susunAlarm, susunKekurangan } from './kepatuhan.js';

const ID_SQL = `TIMESTAMPDIFF(DAY, p.tanggal_lahir, CURDATE()) AS umur_hari,
  EXISTS (SELECT 1 FROM pasien_kontak pk WHERE pk.pasien_id = p.id AND pk.hubungan = 'IBU' AND pk.nik REGEXP '^[0-9]{16}$') AS ada_nik_ibu`;

/** CTE hitungan per kunjungan SELESAI pada periode (filter unit/jenis opsional). */
function cteHitung(f) {
  const where = ["k.status = 'SELESAI'", 'k.waktu_selesai >= ?', 'k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [f.dari, f.sampai];
  if (f.unit_id) {
    where.push('k.unit_id = ?');
    params.push(Number(f.unit_id));
  }
  if (f.jenis) {
    where.push('k.jenis = ?');
    params.push(f.jenis);
  }
  const sql = `WITH kj AS (
      SELECT k.id, k.no_registrasi, k.jenis, k.unit_id, k.pasien_id, k.waktu_selesai FROM kunjungan k WHERE ${where.join(' AND ')}
    ), m AS (
      SELECT kj.*,
        EXISTS (SELECT 1 FROM satusehat_resource r WHERE r.kunjungan_id = kj.id AND r.resource_type = 'Encounter') AS enc_ok,
        (SELECT COUNT(*) FROM diagnosa d WHERE d.kunjungan_id = kj.id) AS n_diag,
        (SELECT COUNT(*) FROM diagnosa d JOIN satusehat_resource r ON r.entitas = 'diagnosa' AND r.entitas_id = d.id AND r.resource_type = 'Condition'
          WHERE d.kunjungan_id = kj.id) AS n_diag_ok,
        (SELECT COUNT(DISTINCT IF(ri.racikan_grup IS NULL, CONCAT('I', ri.id), CONCAT('R', ri.resep_id, '-', ri.racikan_grup)))
           FROM resep rs JOIN resep_item ri ON ri.resep_id = rs.id WHERE rs.kunjungan_id = kj.id AND rs.status = 'DISERAHKAN') AS n_obat,
        (SELECT COUNT(*) FROM satusehat_resource r WHERE r.kunjungan_id = kj.id AND r.resource_type = 'MedicationDispense') AS n_obat_ok,
        (SELECT COUNT(*) FROM order_penunjang_item oi JOIN order_penunjang o ON o.id = oi.order_id
          WHERE o.kunjungan_id = kj.id AND o.jenis = 'LAB' AND o.status = 'SELESAI' AND oi.status <> 'BATAL') AS n_lab,
        (SELECT COUNT(*) FROM satusehat_resource r WHERE r.kunjungan_id = kj.id AND r.resource_type = 'Specimen') AS n_lab_ok,
        (SELECT COUNT(*) FROM order_penunjang_item oi JOIN order_penunjang o ON o.id = oi.order_id
          WHERE o.kunjungan_id = kj.id AND o.jenis = 'RADIOLOGI' AND o.status = 'SELESAI' AND oi.status <> 'BATAL') AS n_rad,
        (SELECT COUNT(*) FROM imaging_pantau ip JOIN order_penunjang o ON o.id = ip.order_id JOIN order_penunjang_item oi ON oi.id = ip.order_item_id
          WHERE ip.kunjungan_id = kj.id AND o.status = 'SELESAI' AND oi.status <> 'BATAL' AND ip.is_status = 'DITERIMA') AS n_rad_ok
      FROM kj
    )`;
  return { sql, params };
}

/** Kondisi SQL "ada kekurangan" (opsional per modul). */
function sqlKurang(modul) {
  const k = {
    ENCOUNTER: 'm.enc_ok = 0',
    CONDITION: '(m.n_diag = 0 OR m.n_diag_ok < m.n_diag)',
    MEDICATION: '(m.n_obat > 0 AND m.n_obat_ok < m.n_obat)',
    SPECIMEN: '(m.n_lab > 0 AND m.n_lab_ok < m.n_lab)',
    IMAGINGSTUDY: '(m.n_rad > 0 AND m.n_rad_ok < m.n_rad)',
  };
  return modul ? k[modul] : `(${Object.values(k).join(' OR ')})`;
}

export async function ringkasanKepatuhan(f) {
  const { sql, params } = cteHitung(f);
  const [tot, perUnit, perHari, enc48, img24, gagal, tanpaNik, cfg] = await Promise.all([
    queryOne(
      `${sql} SELECT COUNT(*) AS total, SUM(m.enc_ok) AS enc_ok, SUM(m.n_diag > 0 AND m.n_diag_ok >= m.n_diag) AS cond_ok,
              SUM(m.n_obat > 0) AS obat_w, SUM(m.n_obat > 0 AND m.n_obat_ok >= m.n_obat) AS obat_ok,
              SUM(m.n_lab > 0) AS lab_w, SUM(m.n_lab > 0 AND m.n_lab_ok >= m.n_lab) AS lab_ok,
              SUM(m.n_rad > 0) AS rad_w, SUM(m.n_rad > 0 AND m.n_rad_ok >= m.n_rad) AS rad_ok FROM m`,
      params,
    ),
    query(
      `${sql} SELECT m.unit_id, u.nama AS unit, COUNT(*) AS total, SUM(m.enc_ok) AS enc_ok, SUM(m.n_diag > 0 AND m.n_diag_ok >= m.n_diag) AS cond_ok,
              SUM(m.n_obat > 0) AS obat_w, SUM(m.n_obat > 0 AND m.n_obat_ok >= m.n_obat) AS obat_ok,
              SUM(m.n_lab > 0) AS lab_w, SUM(m.n_lab > 0 AND m.n_lab_ok >= m.n_lab) AS lab_ok,
              SUM(m.n_rad > 0) AS rad_w, SUM(m.n_rad > 0 AND m.n_rad_ok >= m.n_rad) AS rad_ok
         FROM m JOIN unit u ON u.id = m.unit_id GROUP BY m.unit_id, u.nama ORDER BY total DESC`,
      params,
    ),
    query(
      `${sql} SELECT DATE(m.waktu_selesai) AS tanggal, COUNT(*) AS total, SUM(${sqlKurang()} = 0) AS lengkap FROM m GROUP BY DATE(m.waktu_selesai) ORDER BY tanggal`,
      params,
    ),
    queryOne(`${sql} SELECT COUNT(*) AS n FROM m WHERE m.enc_ok = 0 AND m.waktu_selesai < DATE_SUB(NOW(), INTERVAL 48 HOUR)`, params),
    queryOne(
      `SELECT COUNT(*) AS n FROM imaging_pantau ip JOIN order_penunjang o ON o.id = ip.order_id JOIN kunjungan k ON k.id = ip.kunjungan_id
        WHERE o.status = 'SELESAI' AND ip.is_status = 'MENUNGGU' AND o.waktu_selesai < DATE_SUB(NOW(), INTERVAL 24 HOUR)
          AND o.waktu_selesai >= ? AND o.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)${f.unit_id ? ' AND k.unit_id = ?' : ''}${f.jenis ? ' AND k.jenis = ?' : ''}`,
      [f.dari, f.sampai, ...(f.unit_id ? [Number(f.unit_id)] : []), ...(f.jenis ? [f.jenis] : [])],
    ),
    queryOne(`${sql} SELECT COUNT(*) AS n FROM satusehat_antrian a JOIN m ON m.id = a.kunjungan_id WHERE a.status = 'GAGAL'`, params),
    queryOne(
      `${sql} SELECT COUNT(DISTINCT p.id) AS n FROM m JOIN pasien p ON p.id = m.pasien_id
        WHERE p.ihs_number IS NULL AND (p.nik IS NULL OR p.nik NOT REGEXP '^[0-9]{16}$') AND TIMESTAMPDIFF(DAY, p.tanggal_lahir, CURDATE()) > 365`,
      params,
    ),
    getIntegrasi('SATUSEHAT'),
  ]);
  const susun = (r) => {
    const t = Number(r.total ?? 0);
    const baris = [
      ['ENCOUNTER', t, r.enc_ok],
      ['CONDITION', t, r.cond_ok],
      ['MEDICATION', r.obat_w, r.obat_ok],
      ['SPECIMEN', r.lab_w, r.lab_ok],
      ['IMAGINGSTUDY', r.rad_w, r.rad_ok],
    ];
    return baris.map(([modul, w, ok]) => ({ modul, wajib: Number(w ?? 0), terpenuhi: Number(ok ?? 0), persen: persen(Number(ok ?? 0), Number(w ?? 0)) }));
  };
  const ringkasan = susun(tot ?? {});
  return {
    periode: { dari: f.dari, sampai: f.sampai },
    total_kunjungan: Number(tot?.total ?? 0),
    ringkasan,
    per_unit: perUnit.map((r) => ({ unit_id: r.unit_id, unit: r.unit, total: Number(r.total), modul: susun(r) })),
    per_hari: perHari.map((r) => ({ tanggal: r.tanggal, total: Number(r.total), lengkap: Number(r.lengkap ?? 0), persen: persen(Number(r.lengkap ?? 0), Number(r.total)) })),
    alarm: susunAlarm({
      integrasiAktif: cfg.aktif,
      ringkasan,
      encounterTerlambat: Number(enc48?.n ?? 0),
      imagingTerlambat: Number(img24?.n ?? 0),
      antreanGagal: Number(gagal?.n ?? 0),
      tanpaNik: Number(tanpaNik?.n ?? 0),
    }),
  };
}

const parseJson = (v) => {
  if (v == null || typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

/** Daftar kunjungan dengan kekurangan (paged) + alasan per modul. */
export async function daftarKekurangan(f, paging) {
  const { sql, params } = cteHitung(f);
  const syarat = sqlKurang(f.modul);
  const cari = paging.search ? ' AND (m.no_registrasi LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ?)' : '';
  const pc = paging.search ? [likeParam(paging.search), likeParam(paging.search), likeParam(paging.search)] : [];
  const [rows, count] = await Promise.all([
    query(
      `${sql} SELECT m.*, p.nama AS pasien_nama, p.no_rm, p.ihs_number, p.nik, p.kewarganegaraan, p.jenis_identitas_lain, ${ID_SQL}, u.nama AS unit_nama
         FROM m JOIN pasien p ON p.id = m.pasien_id JOIN unit u ON u.id = m.unit_id
        WHERE ${syarat}${cari} ORDER BY m.waktu_selesai DESC, m.id DESC LIMIT ? OFFSET ?`,
      [...params, ...pc, paging.limit, paging.offset],
    ),
    queryOne(`${sql} SELECT COUNT(*) AS total FROM m JOIN pasien p ON p.id = m.pasien_id WHERE ${syarat}${cari}`, [...params, ...pc]),
  ]);
  if (!rows.length) return { rows: [], total: Number(count?.total ?? 0) };
  const ids = rows.map((r) => r.id);
  const [antrian, tanpaKfa, tanpaLoinc, imaging] = await Promise.all([
    query('SELECT kunjungan_id, resource, status, attempts, last_error, prasyarat FROM satusehat_antrian WHERE kunjungan_id IN (?)', [ids]),
    query(
      `SELECT rs.kunjungan_id, COUNT(*) AS n FROM resep rs JOIN resep_item ri ON ri.resep_id = rs.id JOIN barang b ON b.id = ri.barang_id
        WHERE rs.kunjungan_id IN (?) AND rs.status = 'DISERAHKAN' AND (b.kfa_kode IS NULL OR b.kfa_kode = '') GROUP BY rs.kunjungan_id`,
      [ids],
    ),
    query(
      `SELECT DISTINCT o.kunjungan_id, o.jenis, l.nama FROM order_penunjang o JOIN order_penunjang_item oi ON oi.order_id = o.id JOIN layanan l ON l.id = oi.layanan_id
        WHERE o.kunjungan_id IN (?) AND o.status = 'SELESAI' AND oi.status <> 'BATAL' AND o.jenis IN ('LAB','RADIOLOGI') AND (l.loinc IS NULL OR l.loinc = '')`,
      [ids],
    ),
    query(
      `SELECT ip.kunjungan_id, ip.acsn, ip.sr_status, ip.sr_error, ip.mwl_status, ip.mwl_error, ip.is_status, ip.is_error, ip.jumlah_cek, ip.cek_berikut_at, l.nama AS layanan_nama
         FROM imaging_pantau ip JOIN order_penunjang o ON o.id = ip.order_id JOIN order_penunjang_item oi ON oi.id = ip.order_item_id JOIN layanan l ON l.id = oi.layanan_id
        WHERE ip.kunjungan_id IN (?) AND o.status = 'SELESAI' AND oi.status <> 'BATAL'`,
      [ids],
    ),
  ]);
  return {
    total: Number(count?.total ?? 0),
    rows: rows.map((r) => {
      const ant = {};
      for (const a of antrian.filter((x) => x.kunjungan_id === r.id)) ant[a.resource] = { ...a, prasyarat: parseJson(a.prasyarat) };
      const idn = klasifikasiIdentitas(r);
      return {
        kunjungan_id: r.id,
        no_registrasi: r.no_registrasi,
        jenis: r.jenis,
        unit_nama: r.unit_nama,
        waktu_selesai: r.waktu_selesai,
        pasien_nama: r.pasien_nama,
        no_rm: r.no_rm,
        modul: statusModul(r),
        kekurangan: susunKekurangan(r, {
          antrian: ant,
          alasanIdentitas: idn.alasan && idn.kategori !== 'IHS' ? idn.alasan : null,
          obatTanpaKfa: Number(tanpaKfa.find((x) => x.kunjungan_id === r.id)?.n ?? 0),
          layananTanpaLoinc: {
            lab: tanpaLoinc.filter((x) => x.kunjungan_id === r.id && x.jenis === 'LAB').map((x) => x.nama),
            rad: tanpaLoinc.filter((x) => x.kunjungan_id === r.id && x.jenis === 'RADIOLOGI').map((x) => x.nama),
          },
          imaging: imaging.filter((x) => x.kunjungan_id === r.id),
        }),
      };
    }),
  };
}

export { MODUL, MODUL_FASE };

// =============================================================================
// PASIEN TANPA NIK / TANPA IHS (N2-13)
// =============================================================================
export const STATUS_TL = ['PERLU_TINDAK_LANJUT', 'DIAJUKAN', 'SELESAI', 'TIDAK_DAPAT_DIKIRIM'];

// Padanan SQL builders/identitas.js#klasifikasiIdentitas (untuk filter & paging yang konsisten).
const NIK_SQL = "p.nik REGEXP '^[0-9]{16}$'";
const TANPA_NIK = "(p.nik IS NULL OR p.nik NOT REGEXP '^[0-9]{16}$')";
const WNA_SQL = `(p.jenis_identitas_lain IS NOT NULL OR (TRIM(COALESCE(p.kewarganegaraan, '')) <> ''
  AND LOWER(TRIM(p.kewarganegaraan)) NOT IN ('indonesia','wni','id','idn','warga negara indonesia')))`;
const UMUR_HARI = 'TIMESTAMPDIFF(DAY, p.tanggal_lahir, CURDATE())';
export const SQL_KATEGORI = {
  NIK: NIK_SQL,
  WNA: `${TANPA_NIK} AND ${WNA_SQL}`,
  BAYI: `${TANPA_NIK} AND NOT ${WNA_SQL} AND ${UMUR_HARI} BETWEEN 0 AND 365`,
  TANPA_IDENTITAS: `${TANPA_NIK} AND NOT ${WNA_SQL} AND NOT (${UMUR_HARI} BETWEEN 0 AND 365)`,
};

/** Pasien tanpa IHS Number yang berkunjung pada periode, beserta kategori & tindak lanjut. */
export async function daftarTanpaIhs(f, paging) {
  const where = ['p.ihs_number IS NULL', 'p.deleted_at IS NULL', 'EXISTS (SELECT 1 FROM kunjungan k WHERE k.pasien_id = p.id AND k.status <> \'BATAL\' AND k.waktu_daftar >= ? AND k.waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY))'];
  const params = [f.dari, f.sampai];
  if (f.kategori) where.push(SQL_KATEGORI[f.kategori]);
  else if (!f.semua) where.push(TANPA_NIK);
  if (paging.search) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT p.id, p.no_rm, p.nama, p.jenis_kelamin, p.tanggal_lahir, p.nik, p.kewarganegaraan, p.jenis_identitas_lain, p.ihs_number, ${ID_SQL},
              (SELECT MAX(k.waktu_daftar) FROM kunjungan k WHERE k.pasien_id = p.id) AS kunjungan_terakhir,
              (SELECT COUNT(*) FROM kunjungan k WHERE k.pasien_id = p.id AND k.status <> 'BATAL' AND k.waktu_daftar >= ? AND k.waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY)) AS jumlah_kunjungan,
              t.status AS tl_status, t.catatan AS tl_catatan, t.updated_at AS tl_updated_at
         FROM pasien p LEFT JOIN satusehat_pasien_identitas t ON t.pasien_id = p.id
         ${w} ORDER BY kunjungan_terakhir DESC, p.id DESC LIMIT ? OFFSET ?`,
      [f.dari, f.sampai, ...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM pasien p ${w}`, params),
  ]);
  const hasil = rows.map((r) => {
    const k = klasifikasiIdentitas(r);
    return {
      pasien_id: r.id,
      no_rm: r.no_rm,
      nama: r.nama,
      jenis_kelamin: r.jenis_kelamin,
      tanggal_lahir: r.tanggal_lahir,
      kewarganegaraan: r.kewarganegaraan,
      jenis_identitas_lain: r.jenis_identitas_lain,
      punya_nik: /^\d{16}$/.test(String(r.nik ?? '')),
      kategori: k.kategori,
      kategori_label: KATEGORI_IDENTITAS[k.kategori],
      otomatis: k.otomatis,
      alasan: k.alasan,
      kunjungan_terakhir: r.kunjungan_terakhir,
      jumlah_kunjungan: Number(r.jumlah_kunjungan ?? 0),
      tindak_lanjut: r.tl_status ? { status: r.tl_status, catatan: r.tl_catatan, updated_at: r.tl_updated_at } : null,
    };
  });
  return { rows: hasil, total: Number(count?.total ?? 0) };
}

export async function simpanTindakLanjut(pasienId, { status, catatan }, userId) {
  const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasienId]);
  if (!p) throw NotFound('Pasien');
  await query(
    `INSERT INTO satusehat_pasien_identitas (pasien_id, status, catatan, updated_by) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE status = VALUES(status), catatan = VALUES(catatan), updated_by = VALUES(updated_by)`,
    [pasienId, status, catatan ?? null, userId],
  );
  return queryOne('SELECT pasien_id, status, catatan, updated_at FROM satusehat_pasien_identitas WHERE pasien_id = ?', [pasienId]);
}
