/**
 * DATASET PENELITIAN TERSAMAR (N2-23; Permenkes 6/2026 Ps. 34 ayat 1–2; UU 27/2022 PDP).
 *
 * Prinsip:
 *  - Hanya variabel yang DISETUJUI pada registrasi penelitian (whitelist VARIABEL) yang dikeluarkan.
 *  - Identitas langsung tidak pernah dikeluarkan: nama, NIK, No. RM, No. BPJS, alamat, telepon, tanggal lahir.
 *    Subjek & kunjungan memakai KODE PSEUDONIM per penelitian (HMAC-SHA256 dengan garam penelitian +
 *    APP_KEY) → kode subjek yang sama tidak dapat ditautkan antar-penelitian.
 *  - Tanggal disamarkan menjadi bulan (YYYY-MM); umur dapat dipilih tahun penuh atau kelompok 5-tahunan.
 *  - Pasien berstatus rahasia (is_rahasia) & kunjungan BATAL selalu dikecualikan.
 *  - Populasi dibatasi `lingkup_data` (periode, jenis kunjungan, awalan ICD-10 diagnosis utama, unit).
 * KETERBATASAN: k-anonimitas tidak dihitung otomatis — Komite Etik/Unit Penelitian menilai risiko
 * re-identifikasi saat menyetujui kombinasi variabel.
 */
import crypto from 'node:crypto';
import { query, queryOne } from '../../db/pool.js';
import { env } from '../../config/env.js';

export const VARIABEL = {
  JENIS_KELAMIN: 'Jenis kelamin',
  UMUR_TAHUN: 'Umur saat kunjungan (tahun)',
  KELOMPOK_UMUR: 'Kelompok umur 5-tahunan',
  JENIS_KUNJUNGAN: 'Jenis kunjungan (RJ/IGD/RI)',
  BULAN_KUNJUNGAN: 'Bulan kunjungan (YYYY-MM)',
  LAMA_RAWAT: 'Lama rawat (hari)',
  UNIT: 'Unit/ruang pelayanan',
  PENJAMIN_JENIS: 'Jenis penjamin (umum/BPJS/asuransi/...)',
  DIAGNOSIS_UTAMA: 'Diagnosis utama (ICD-10)',
  DIAGNOSIS_SEKUNDER: 'Diagnosis sekunder & komplikasi (ICD-10)',
  PROSEDUR: 'Prosedur (ICD-9-CM)',
  CARA_PULANG: 'Cara pulang',
  KEADAAN_PULANG: 'Keadaan pulang',
  TTV_PERTAMA: 'Tanda vital pertama (TD, nadi, RR, suhu, SpO₂)',
  OBAT: 'Obat diserahkan (nama generik/ATC)',
};

export const kode = (salt, jenis, id) => crypto.createHmac('sha256', `${env.APP_KEY}|${salt}`).update(`${jenis}|${id}`).digest('hex').slice(0, 12).toUpperCase();

/** WHERE populasi penelitian dari lingkup_data. */
function wherePopulasi(l) {
  const where = ["k.status <> 'BATAL'", 'COALESCE(p.is_rahasia, 0) = 0', 'k.waktu_daftar >= ?', 'k.waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [l.periode_dari, l.periode_sampai];
  if (l.jenis_kunjungan?.length) {
    where.push('k.jenis IN (?)');
    params.push(l.jenis_kunjungan);
  }
  if (l.unit_ids?.length) {
    where.push('k.unit_id IN (?)');
    params.push(l.unit_ids);
  }
  if (l.icd10_awalan?.length) {
    where.push(`EXISTS (SELECT 1 FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' AND (${l.icd10_awalan.map(() => 'd.icd10_kode LIKE ?').join(' OR ')}))`);
    params.push(...l.icd10_awalan.map((x) => `${String(x).replace(/[\\%_]/g, '')}%`));
  }
  return { where: where.join(' AND '), params };
}

export async function hitungPopulasi(lingkup) {
  const { where, params } = wherePopulasi(lingkup);
  const r = await queryOne(`SELECT COUNT(*) AS n FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE ${where}`, params);
  return Number(r.n);
}

const kelompokUmur = (u) => (u == null ? '' : u >= 85 ? '85+' : `${Math.floor(u / 5) * 5}-${Math.floor(u / 5) * 5 + 4}`);

/**
 * Bangun dataset tersamar.
 * @param {{ salt:string, lingkup_data:object, variabel:string[] }} pnl
 * @param {{ limit?:number, offset?:number }} opt
 * @returns {Promise<{ columns:{key:string,label:string}[], rows:object[], total:number }>}
 */
export async function bangunDataset(pnl, { limit = 50, offset = 0 } = {}) {
  const v = new Set(pnl.variabel);
  const { where, params } = wherePopulasi(pnl.lingkup_data);
  const [rows, total] = await Promise.all([
    query(
      `SELECT k.id, k.pasien_id, k.jenis, k.waktu_daftar, k.waktu_selesai, COALESCE(k.waktu_mulai, k.waktu_daftar) AS waktu_masuk, k.cara_pulang, k.keadaan_pulang,
              p.jenis_kelamin, TIMESTAMPDIFF(YEAR, p.tanggal_lahir, k.waktu_daftar) AS umur, u.nama AS unit_nama, pj.jenis AS penjamin_jenis
         FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id LEFT JOIN penjamin pj ON pj.id = k.penjamin_id
        WHERE ${where} ORDER BY k.id LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    ),
    hitungPopulasi(pnl.lingkup_data),
  ]);
  const ids = rows.map((r) => r.id);
  const ambil = async (aktif, sql) => (aktif && ids.length ? query(sql, [ids]) : []);
  const [dx, pr, ttv, obat] = await Promise.all([
    ambil(v.has('DIAGNOSIS_UTAMA') || v.has('DIAGNOSIS_SEKUNDER'), 'SELECT kunjungan_id, icd10_kode, tipe FROM diagnosa WHERE kunjungan_id IN (?) ORDER BY id'),
    ambil(v.has('PROSEDUR'), 'SELECT kunjungan_id, icd9_kode FROM prosedur WHERE kunjungan_id IN (?) ORDER BY waktu, id'),
    ambil(
      v.has('TTV_PERTAMA'),
      `SELECT t.kunjungan_id, t.sistolik, t.diastolik, t.nadi, t.respirasi, t.suhu, t.spo2 FROM tanda_vital t
        WHERE t.kunjungan_id IN (?) AND t.deleted_at IS NULL AND t.id = (SELECT t2.id FROM tanda_vital t2 WHERE t2.kunjungan_id = t.kunjungan_id AND t2.deleted_at IS NULL ORDER BY t2.waktu, t2.id LIMIT 1)`,
    ),
    ambil(
      v.has('OBAT'),
      `SELECT r.kunjungan_id, COALESCE(NULLIF(b.nama_generik, ''), b.nama) AS nama, b.atc_kode FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
        WHERE r.kunjungan_id IN (?) AND r.status = 'DISERAHKAN' AND b.jenis = 'OBAT'`,
    ),
  ]);
  const grup = (list) => {
    const m = new Map();
    for (const x of list) {
      if (!m.has(x.kunjungan_id)) m.set(x.kunjungan_id, []);
      m.get(x.kunjungan_id).push(x);
    }
    return m;
  };
  const gDx = grup(dx);
  const gPr = grup(pr);
  const gTtv = grup(ttv);
  const gOb = grup(obat);

  const columns = [{ key: 'kode_subjek', label: 'Kode subjek' }, { key: 'kode_kunjungan', label: 'Kode kunjungan' }];
  for (const k of Object.keys(VARIABEL)) {
    if (!v.has(k)) continue;
    if (k === 'TTV_PERTAMA') {
      columns.push(...[['td_sistolik', 'TD sistolik'], ['td_diastolik', 'TD diastolik'], ['nadi', 'Nadi'], ['respirasi', 'RR'], ['suhu', 'Suhu'], ['spo2', 'SpO₂']].map(([key, label]) => ({ key, label })));
    } else columns.push({ key: k.toLowerCase(), label: VARIABEL[k] });
  }
  const data = rows.map((r) => {
    const o = { kode_subjek: kode(pnl.salt, 'S', r.pasien_id), kode_kunjungan: kode(pnl.salt, 'K', r.id) };
    if (v.has('JENIS_KELAMIN')) o.jenis_kelamin = r.jenis_kelamin;
    if (v.has('UMUR_TAHUN')) o.umur_tahun = r.umur;
    if (v.has('KELOMPOK_UMUR')) o.kelompok_umur = kelompokUmur(r.umur == null ? null : Number(r.umur));
    if (v.has('JENIS_KUNJUNGAN')) o.jenis_kunjungan = r.jenis;
    if (v.has('BULAN_KUNJUNGAN')) o.bulan_kunjungan = String(r.waktu_daftar).slice(0, 7);
    if (v.has('LAMA_RAWAT')) o.lama_rawat = r.jenis === 'RI' && r.waktu_selesai ? Math.max(1, Math.round((new Date(String(r.waktu_selesai).slice(0, 10)) - new Date(String(r.waktu_masuk).slice(0, 10))) / 86_400_000)) : '';
    if (v.has('UNIT')) o.unit = r.unit_nama;
    if (v.has('PENJAMIN_JENIS')) o.penjamin_jenis = r.penjamin_jenis ?? '';
    const d = gDx.get(r.id) ?? [];
    if (v.has('DIAGNOSIS_UTAMA')) o.diagnosis_utama = d.find((x) => x.tipe === 'PRIMER')?.icd10_kode ?? '';
    if (v.has('DIAGNOSIS_SEKUNDER')) o.diagnosis_sekunder = d.filter((x) => x.tipe === 'SEKUNDER' || x.tipe === 'KOMPLIKASI').map((x) => x.icd10_kode).join(';');
    if (v.has('PROSEDUR')) o.prosedur = (gPr.get(r.id) ?? []).map((x) => x.icd9_kode).join(';');
    if (v.has('CARA_PULANG')) o.cara_pulang = r.cara_pulang ?? '';
    if (v.has('KEADAAN_PULANG')) o.keadaan_pulang = r.keadaan_pulang ?? '';
    if (v.has('TTV_PERTAMA')) {
      const t = (gTtv.get(r.id) ?? [])[0] ?? {};
      Object.assign(o, { td_sistolik: t.sistolik ?? '', td_diastolik: t.diastolik ?? '', nadi: t.nadi ?? '', respirasi: t.respirasi ?? '', suhu: t.suhu ?? '', spo2: t.spo2 ?? '' });
    }
    if (v.has('OBAT')) o.obat = [...new Set((gOb.get(r.id) ?? []).map((x) => (x.atc_kode ? `${x.nama} [${x.atc_kode}]` : x.nama)))].join(';');
    return o;
  });
  return { columns, rows: data, total };
}
