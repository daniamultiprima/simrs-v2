/**
 * KLAIM JKN — alur dari pasien pulang sampai klaim dibayar BPJS.
 *
 *   DRAFT ─▶ KODING ─▶ SIAP ─▶ GROUPED ─▶ FINAL ─▶ TERKIRIM ─▶ LAYAK ─▶ DIBAYAR
 *                ▲        │         │         │          ├─▶ PENDING ─▶ (perbaiki → TERKIRIM / KODING)
 *                └────────┴─────────┴─────────┘          ├─▶ DISPUTE ─▶ LAYAK / TIDAK_LAYAK
 *                         (buka ulang koding)             └─▶ TIDAK_LAYAK
 *
 *  - KODING  : koder mengisi diagnosis & prosedur (ICD-10 / ICD-9-CM) — hasil disimpan di klaim.koding
 *  - SIAP    : audit pra-kirim tanpa error
 *  - GROUPED : sudah di-grouping via E-Klaim (INA-CBG / iDRG) → tarif klaim
 *  - FINAL   : claim_final di E-Klaim (dikunci) — diblokir bila audit masih error
 *  - TERKIRIM: dikirim ke BPJS (send_claim_individual / manual / kolektif)
 *  - verifikasi BPJS diinput manual atau impor, lalu pembayaran dicatat
 * Setiap perubahan status dicatat di klaim_riwayat & memicu event 'klaim.status'
 * (didengar modul akuntansi untuk jurnal piutang/pendapatan).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { eklaimCall, isDuplikatSep } from '../bpjs/eklaim.js';
import { eklaimClaimData, eklaimClaimDataTambahan, eklaimNewClaimData, hasilGrouperInacbg, kelompokTarifRs, kodingIdrg, nomorKartuEklaim } from '../bpjs/bpjs.payload.js';
import { auditKlaim, kodingEfektif } from './klaim.audit.js';
import { formatDate } from '../../utils/date.js';
import { dataKlinisOtomatis, efektifkan } from './data-klinis.js';
import { getPengaturanLanjut, payorKlaim, tambahBulan, selisihHari } from './pengaturan-lanjut.js';
import { catatSengketaVerifikasi, tandaiSengketaDijawab } from './sengketa.js';
import { kodeTarifEklaim } from '../pengaturan/klasifikasi.service.js';

/** Diagnosis TB yang wajib divalidasi SITB sebelum final (manual E-Klaim 5.10 §33: A15.*–A19.*). */
export const adaDiagnosisTb = (koding) => (koding?.diagnosa ?? []).some((d) => /^A1[5-9]/i.test(String(d.kode ?? '')));

/** Kolom hasil grouping yang dikosongkan saat koding berubah / grouping ulang. */
const RESET_GROUPING = { tarif_klaim: null, kode_grup: null, hasil_grouper: null, tarif_dasar: null, special_cmg: null, special_cmg_hasil: null, tarif_special_cmg: null, grouping_stage: null };

export const STATUS_KLAIM = ['DRAFT', 'KODING', 'SIAP', 'GROUPED', 'FINAL', 'TERKIRIM', 'LAYAK', 'PENDING', 'DISPUTE', 'TIDAK_LAYAK', 'DIBAYAR'];

export const TRANSISI = {
  DRAFT: ['KODING'],
  KODING: ['KODING', 'SIAP'],
  SIAP: ['KODING', 'GROUPED'],
  GROUPED: ['KODING', 'GROUPED', 'FINAL'],
  FINAL: ['KODING', 'TERKIRIM'],
  TERKIRIM: ['LAYAK', 'PENDING', 'DISPUTE', 'TIDAK_LAYAK'],
  PENDING: ['KODING', 'TERKIRIM'],
  DISPUTE: ['LAYAK', 'TIDAK_LAYAK'],
  LAYAK: ['DIBAYAR'],
  TIDAK_LAYAK: [],
  DIBAYAR: [],
};

export function assertTransisi(dari, ke) {
  if (!TRANSISI[dari]?.includes(ke)) throw Conflict(`Status klaim tidak bisa diubah dari ${dari} ke ${ke}`);
}

/** Ubah status + catat riwayat + event (dalam transaksi). */
export async function ubahStatus(conn, klaim, ke, { catatan = null, userId = null, extra = {} } = {}) {
  assertTransisi(klaim.status, ke);
  const cols = { status: ke, ...extra };
  const entries = Object.entries(cols);
  await query(`UPDATE klaim SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), klaim.id], conn);
  await query('INSERT INTO klaim_riwayat (klaim_id, dari_status, ke_status, catatan, pengguna_id) VALUES (?, ?, ?, ?, ?)', [klaim.id, klaim.status, ke, catatan, userId], conn);
  const nominal = extra.nominal_dibayar ?? extra.nominal_disetujui ?? klaim.tarif_klaim ?? null;
  // tanggal: jurnal pelunasan/verifikasi memakai tanggal bayar / verifikasi yang diinput (bukan hari input).
  const tanggal = extra.tgl_bayar ?? extra.tgl_verifikasi ?? null;
  onCommit(conn, () => emitEvent('klaim.status', { klaimId: klaim.id, kunjunganId: klaim.kunjungan_id, status: ke, nominal: nominal == null ? null : Number(nominal), tanggal }));
}

/** Pastikan baris klaim ada untuk kunjungan JKN yang sudah selesai. */
export async function ensureKlaim(kunjunganId, conn) {
  const k = await queryOne(
    `SELECT k.id, k.status, k.no_sep, pj.jenis AS penjamin_jenis, (SELECT total - diskon FROM tagihan t WHERE t.kunjungan_id = k.id) AS tarif_rs
       FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id WHERE k.id = ?`,
    [kunjunganId],
    conn,
  );
  if (!k) throw NotFound('Kunjungan');
  if (k.penjamin_jenis !== 'BPJS') throw BadRequest('Kunjungan ini bukan pasien JKN');
  await query('INSERT IGNORE INTO klaim (kunjungan_id, no_sep, tarif_rs) VALUES (?, ?, ?)', [kunjunganId, k.no_sep, k.tarif_rs ?? 0], conn);
  // Selalu segarkan No. SEP & tarif RS selama klaim belum final. Payor non-JKN (N1-08) memakai nomor
  // klaim dari generate_claim_number sebagai nomor_sep E-Klaim → nomor itu yang dipertahankan.
  await query("UPDATE klaim SET no_sep = COALESCE(nomor_klaim, ?), tarif_rs = ? WHERE kunjungan_id = ? AND status IN ('DRAFT','KODING','SIAP','GROUPED')", [k.no_sep, k.tarif_rs ?? 0, kunjunganId], conn);
  return queryOne('SELECT * FROM klaim WHERE kunjungan_id = ?', [kunjunganId], conn);
}

export async function lockKlaim(conn, id) {
  const k = await queryOne('SELECT * FROM klaim WHERE id = ? FOR UPDATE', [id], conn);
  if (!k) throw NotFound('Klaim');
  return k;
}

// ---- Pengaturan klaim (disimpan di tabel pengaturan, kunci 'klaim') ---------
export const DEFAULT_PENGATURAN = { batas_kirim_hari_kerja: 10, peringatan_hari_kerja: 3 };
export async function getPengaturanKlaim() {
  const row = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'klaim'");
  return { ...DEFAULT_PENGATURAN, ...(row?.nilai ?? {}) };
}
export async function setPengaturanKlaim(nilai, userId) {
  await query(
    "INSERT INTO pengaturan (kunci, nilai, is_publik, updated_by) VALUES ('klaim', ?, 0, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)",
    [JSON.stringify(nilai), userId],
  );
}

/** Jumlah hari kerja (Senin–Jumat) dari tanggal a sampai b. O(1): aging memuat klaim bertahun-tahun. */
export function hariKerja(a, b) {
  const start = Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`);
  const end = Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`);
  if (!(end > start)) return 0;
  const hari = Math.round((end - start) / 86_400_000);
  let n = Math.floor(hari / 7) * 5;
  const w0 = new Date(start).getUTCDay();
  for (let i = 0; i < hari % 7; i++) {
    const w = (w0 + i) % 7;
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

// ---- Daftar / worklist ------------------------------------------------------
const SELECT_LIST = `
  SELECT k.id AS kunjungan_id, k.no_registrasi, k.jenis, k.no_sep, k.waktu_daftar, k.waktu_selesai, k.status AS status_kunjungan,
         p.no_rm, p.nama AS pasien_nama, u.nama AS unit_nama,
         kl.id AS klaim_id, COALESCE(kl.status, 'DRAFT') AS status, kl.tarif_rs, kl.tarif_klaim, kl.kode_grup, kl.severity,
         kl.tgl_kirim, kl.nominal_dibayar, kl.updated_at,
         (SELECT d.icd10_kode FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' LIMIT 1) AS diagnosa_primer
    FROM kunjungan k
    JOIN penjamin pj ON pj.id = k.penjamin_id AND pj.jenis = 'BPJS'
    JOIN pasien p ON p.id = k.pasien_id
    JOIN unit u ON u.id = k.unit_id
    LEFT JOIN klaim kl ON kl.kunjungan_id = k.id`;

export async function list({ status, jenis, dari, sampai, q, page = 1, limit = 50 }) {
  const where = ["k.status = 'SELESAI'"];
  const params = [];
  if (status) {
    where.push("COALESCE(kl.status, 'DRAFT') = ?");
    params.push(status);
  }
  if (jenis) {
    where.push('k.jenis = ?');
    params.push(jenis);
  }
  if (dari) {
    where.push('k.waktu_selesai >= ?');
    params.push(dari);
  }
  if (sampai) {
    where.push('k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(sampai);
  }
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR k.no_sep LIKE ? OR k.no_registrasi LIKE ?)');
    const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like, like, like);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const lim = Math.min(200, Math.max(1, Number(limit) || 50));
  const off = (Math.max(1, Number(page) || 1) - 1) * lim;
  const [rows, count, rekap] = await Promise.all([
    query(`${SELECT_LIST} ${w} ORDER BY k.waktu_selesai DESC LIMIT ? OFFSET ?`, [...params, lim, off]),
    queryOne(`SELECT COUNT(*) AS total FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id AND pj.jenis = 'BPJS' JOIN pasien p ON p.id = k.pasien_id LEFT JOIN klaim kl ON kl.kunjungan_id = k.id ${w}`, params),
    query(
      `SELECT COALESCE(kl.status, 'DRAFT') AS status, COUNT(*) AS n, SUM(COALESCE(kl.tarif_klaim, 0)) AS nilai
         FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id AND pj.jenis = 'BPJS' JOIN pasien p ON p.id = k.pasien_id LEFT JOIN klaim kl ON kl.kunjungan_id = k.id
        ${w} GROUP BY COALESCE(kl.status, 'DRAFT')`,
      params,
    ),
  ]);
  return { rows, meta: { page: Number(page) || 1, limit: lim, total: count.total, totalPages: Math.max(1, Math.ceil(count.total / lim)) }, rekap };
}

// ---- Detail -----------------------------------------------------------------
export async function detail(kunjunganId) {
  const klaim = await ensureKlaim(kunjunganId);
  const [kunjungan, koding, audit, riwayat, tagihan] = await Promise.all([
    queryOne(
      `SELECT k.*, p.no_rm, p.nama AS pasien_nama, p.tanggal_lahir, p.jenis_kelamin, p.no_bpjs, u.nama AS unit_nama, n.nama AS dokter_nama, kl.nama AS kelas_nama
         FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id
         LEFT JOIN nakes n ON n.id = k.dokter_id LEFT JOIN kelas kl ON kl.id = k.kelas_id WHERE k.id = ?`,
      [kunjunganId],
    ),
    kodingEfektif(kunjunganId, klaim),
    auditKlaim(kunjunganId, klaim),
    query('SELECT r.*, u.nama AS pengguna_nama FROM klaim_riwayat r LEFT JOIN pengguna u ON u.id = r.pengguna_id WHERE r.klaim_id = ? ORDER BY r.id', [klaim.id]),
    query(
      `SELECT ti.sumber, SUM(ti.subtotal) AS subtotal FROM tagihan t JOIN tagihan_item ti ON ti.tagihan_id = t.id AND ti.deleted_at IS NULL
        WHERE t.kunjungan_id = ? GROUP BY ti.sumber`,
      [kunjunganId],
    ),
  ]);
  // Nama diagnosa/prosedur untuk tampilan.
  const icd10 = koding.diagnosa.length ? await query('SELECT kode, nama FROM icd10 WHERE kode IN (?)', [koding.diagnosa.map((d) => d.kode)]) : [];
  const icd9 = koding.prosedur.length ? await query('SELECT kode, nama FROM icd9cm WHERE kode IN (?)', [koding.prosedur.map((d) => d.kode)]) : [];
  const nama10 = Object.fromEntries(icd10.map((r) => [r.kode, r.nama]));
  const nama9 = Object.fromEntries(icd9.map((r) => [r.kode, r.nama]));
  return {
    klaim,
    kunjungan,
    koding: {
      diagnosa: koding.diagnosa.map((d) => ({ ...d, nama: nama10[d.kode] ?? null })),
      prosedur: koding.prosedur.map((d) => ({ ...d, nama: nama9[d.kode] ?? null })),
      sumber: klaim.koding?.diagnosa?.length ? 'KODER' : 'RME',
    },
    audit,
    riwayat,
    tagihan,
    transisi: TRANSISI[klaim.status],
  };
}

// ---- Koding -----------------------------------------------------------------
export async function simpanKoding(kunjunganId, koding, userId) {
  return transaction(async (conn) => {
    const klaim = await ensureKlaim(kunjunganId, conn);
    const k = await lockKlaim(conn, klaim.id);
    if (!['DRAFT', 'KODING', 'SIAP', 'GROUPED', 'PENDING'].includes(k.status)) throw Conflict(`Koding terkunci (status ${k.status}). Buka ulang koding terlebih dahulu.`);
    const primer = koding.diagnosa.filter((d) => d.tipe === 'PRIMER');
    if (primer.length !== 1) throw BadRequest('Harus ada tepat satu diagnosis utama (PRIMER)');
    const kode10 = [...new Set(koding.diagnosa.map((d) => d.kode))];
    if (kode10.length !== koding.diagnosa.length) throw BadRequest('Kode diagnosis tidak boleh ganda');
    const ada10 = await query('SELECT kode FROM icd10 WHERE kode IN (?)', [kode10], conn);
    const tidakAda = kode10.filter((x) => !ada10.some((r) => r.kode === x));
    if (tidakAda.length) throw BadRequest(`Kode ICD-10 tidak dikenal: ${tidakAda.join(', ')}`);
    if (koding.prosedur.length) {
      const kode9 = koding.prosedur.map((d) => d.kode);
      const ada9 = await query('SELECT kode FROM icd9cm WHERE kode IN (?)', [kode9], conn);
      const tidak9 = kode9.filter((x) => !ada9.some((r) => r.kode === x));
      if (tidak9.length) throw BadRequest(`Kode ICD-9-CM tidak dikenal: ${tidak9.join(', ')}`);
    }
    await query('UPDATE klaim SET koding = ?, coder_id = ? WHERE id = ?', [JSON.stringify(koding), userId, k.id], conn);
    if (k.status !== 'KODING') await ubahStatus(conn, k, 'KODING', { catatan: 'Koding diperbarui', userId, extra: k.status === 'GROUPED' ? RESET_GROUPING : {} });
    return queryOne('SELECT * FROM klaim WHERE id = ?', [k.id], conn);
  });
}

/** Tandai SIAP bila audit tidak ada error. */
export async function tandaiSiap(kunjunganId, userId) {
  const klaim = await ensureKlaim(kunjunganId);
  const a = await auditKlaim(kunjunganId, klaim);
  if (!a.lolos) throw Conflict(`Masih ada ${a.error} kesalahan pada audit klaim — perbaiki terlebih dahulu`);
  return transaction(async (conn) => {
    const k = await lockKlaim(conn, klaim.id);
    if (k.status === 'DRAFT') await ubahStatus(conn, k, 'KODING', { catatan: 'Koding dari RME', userId });
    const k2 = await lockKlaim(conn, klaim.id);
    await ubahStatus(conn, k2, 'SIAP', { catatan: `Audit lolos (${a.peringatan} peringatan)`, userId, extra: { berkas: JSON.stringify(a.hasil) } });
  });
}

// ---- E-Klaim ------------------------------------------------------------------
/** Kelompokkan tagihan per kategori tarif_rs E-Klaim (lihat kelompokTarifRs di bpjs.payload.js). */
async function tarifRsEklaim(kunjunganId) {
  const items = await query(
    `SELECT ti.sumber, ti.ref_tipe, ti.subtotal, l.kategori AS kategori_layanan, b.jenis AS jenis_barang, kl.kode AS kelas_kode, ri.kronis
       FROM tagihan t JOIN tagihan_item ti ON ti.tagihan_id = t.id AND ti.deleted_at IS NULL
       LEFT JOIN tindakan td ON ti.ref_tipe = 'tindakan' AND td.id = ti.ref_id LEFT JOIN layanan l ON l.id = td.layanan_id
       LEFT JOIN resep_item ri ON ti.ref_tipe = 'resep_item' AND ri.id = ti.ref_id LEFT JOIN barang b ON b.id = ri.barang_id
       LEFT JOIN kunjungan_bed kb ON ti.ref_tipe = 'kunjungan_bed' AND kb.id = ti.ref_id LEFT JOIN kelas kl ON kl.id = kb.kelas_id
      WHERE t.kunjungan_id = ?`,
    [kunjunganId],
  );
  return kelompokTarifRs(items);
}

const benar = (v) => v === true || v === 1 || v === '1' || v === 'true';

/**
 * Kirim data ke E-Klaim & jalankan grouper.
 *  INA-CBG : new_claim → set_claim_data → grouper stage 1
 *  iDRG    : new_claim → set_claim_data → idrg_diagnosa_set → idrg_procedure_set → grouper{idrg}
 *            → idrg_grouper_final → idrg_to_inacbg_import → grouper{inacbg} stage 1
 */
export async function grouping(kunjunganId, user) {
  const klaim = await ensureKlaim(kunjunganId);
  if (!['SIAP', 'GROUPED'].includes(klaim.status)) throw Conflict('Klaim harus berstatus SIAP (audit lolos) sebelum grouping');
  const { sep, cfg, koding } = await kirimDataEklaim(kunjunganId, klaim, user.id);
  const uid = user.id;

  // 3. grouper
  let g;
  if (benar(cfg.konfigurasi.idrg)) {
    const kd = kodingIdrg(koding);
    await eklaimCall('idrg_diagnosa_set', { nomor_sep: sep, diagnosa: kd.diagnosa }, { meta: { nomor_sep: sep }, penggunaId: uid });
    await eklaimCall('idrg_procedure_set', { nomor_sep: sep, procedure: kd.procedure }, { meta: { nomor_sep: sep }, penggunaId: uid });
    await eklaimCall('grouper', { nomor_sep: sep }, { meta: { stage: '1', grouper: 'idrg' }, penggunaId: uid, full: true });
    await eklaimCall('idrg_grouper_final', { nomor_sep: sep }, { penggunaId: uid });
    await eklaimCall('idrg_to_inacbg_import', { nomor_sep: sep }, { penggunaId: uid });
    g = await eklaimCall('grouper', { nomor_sep: sep }, { meta: { stage: '1', grouper: 'inacbg' }, penggunaId: uid, full: true });
  } else {
    g = await eklaimCall('grouper', { nomor_sep: sep }, { meta: { stage: '1' }, penggunaId: uid, full: true });
  }
  const h = hasilGrouperInacbg(g);

  await transaction(async (conn) => {
    const kk = await lockKlaim(conn, klaim.id);
    await ubahStatus(conn, kk, 'GROUPED', {
      catatan: `Grouping ${h.kode ?? '-'} (${h.tarif})${h.error ? ' — hasil grouper ERROR, periksa koding' : ''}${h.specialCmgOption.length ? ` · ${h.specialCmgOption.length} opsi special CMG` : ''}`,
      userId: uid,
      // Stage 1 → hasil special CMG (stage 2) lama tidak berlaku lagi.
      extra: { ...RESET_GROUPING, tarif_klaim: h.tarif || null, kode_grup: h.kode, deskripsi_grup: h.deskripsi, severity: h.severity, hasil_grouper: JSON.stringify(g), tarif_dasar: h.tarifDasar || null, grouping_stage: 1 },
    });
  });

  // SITB (N1-06): nomor register sudah diisi tetapi belum tervalidasi → validasi sekarang (klaim sudah ada
  // di E-Klaim). Kegagalan TIDAK menggagalkan grouping; status & pesan tersimpan untuk ditindaklanjuti koder.
  let sitb = null;
  if (adaDiagnosisTb(koding) && klaim.sitb_no_register && klaim.sitb_status !== 'VALID') {
    sitb = await validasiSitbEklaim(klaim.id, sep, klaim.sitb_no_register, uid).catch((err) => ({ status: 'GAGAL', detail: err.message }));
  }
  return { kode: h.kode, tarif: h.tarif, hasil: g, specialCmgOption: h.specialCmgOption, error: h.error, sitb };
}

/**
 * Panggil sitb_validate (manual 5.10 §33) & simpan hasilnya. response.status VALID|INVALID.
 * @returns {Promise<{ status:'VALID'|'INVALID', detail:string, data:any[] }>}
 */
export async function validasiSitbEklaim(klaimId, nomorSep, nomorRegister, userId) {
  const json = await eklaimCall('sitb_validate', { nomor_sep: nomorSep, nomor_register_sitb: nomorRegister }, { penggunaId: userId, full: true });
  const r = json?.response ?? {};
  const status = String(r.status ?? '').toUpperCase() === 'VALID' ? 'VALID' : 'INVALID';
  const detail = String(r.detail ?? (status === 'VALID' ? 'Nomor register valid' : 'Nomor register tidak valid')).slice(0, 255);
  await transaction(async (conn) => {
    const kk = await lockKlaim(conn, klaimId);
    await query('UPDATE klaim SET sitb_no_register = ?, sitb_status = ?, sitb_detail = ?, sitb_at = NOW(), sitb_by = ? WHERE id = ?', [nomorRegister, status, detail, userId, kk.id], conn);
    await query('INSERT INTO klaim_riwayat (klaim_id, dari_status, ke_status, catatan, pengguna_id) VALUES (?, ?, ?, ?, ?)', [kk.id, kk.status, kk.status, `Validasi SITB ${nomorRegister}: ${status} — ${detail}`.slice(0, 500), userId], conn);
  });
  return { status, detail, data: Array.isArray(json?.validation?.data) ? json.validation.data : [] };
}

/**
 * Data kunjungan + payor + data klinis untuk E-Klaim, lalu new_claim (abaikan duplikat E2007) &
 * set_claim_data. Dipakai grouping & validasi SITB (keduanya butuh klaim sudah ada di E-Klaim).
 */
export async function kirimDataEklaim(kunjunganId, klaim, uid) {
  const k = await queryOne(
    `SELECT k.*, p.no_rm, p.nama, p.tanggal_lahir, p.jenis_kelamin, p.no_bpjs, p.nik, p.jenis_identitas_lain, p.no_identitas_lain, n.nama AS dokter_nama, kl.kode_bpjs AS kelas_bpjs, kh.kode_bpjs AS hak_bpjs, ka.jenis AS asal_jenis,
            (SELECT tv.sistolik FROM tanda_vital tv WHERE tv.kunjungan_id = k.id AND tv.sistolik IS NOT NULL ORDER BY tv.waktu DESC LIMIT 1) AS sistole,
            (SELECT tv.diastolik FROM tanda_vital tv WHERE tv.kunjungan_id = k.id AND tv.diastolik IS NOT NULL ORDER BY tv.waktu DESC LIMIT 1) AS diastole
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id LEFT JOIN nakes n ON n.id = k.dokter_id LEFT JOIN kelas kl ON kl.id = k.kelas_id
       LEFT JOIN kelas kh ON kh.id = k.kelas_hak_id
       LEFT JOIN kunjungan ka ON ka.id = k.kunjungan_asal_id WHERE k.id = ?`,
    [kunjunganId],
  );
  const pg = await getPengaturanLanjut();
  const payor = payorKlaim(pg, klaim.payor_kode);
  if (!payor) throw Conflict(`Payor E-Klaim "${klaim.payor_kode}" tidak ada lagi di pengaturan klaim — pilih ulang payor`);
  if (!payor.payor_id || !payor.payor_cd) throw Conflict(`Payor ${payor.label}: payor_id & payor_cd belum diisi di Pengaturan klaim (lihat menu E-Klaim → Setup → Jaminan)`);
  // Payor non-JKN (mis. Jaminan Bayi Baru Lahir): nomor_sep = nomor klaim hasil generate_claim_number.
  const sep = payor.nomor_klaim ? klaim.nomor_klaim : k.no_sep;
  if (!sep) throw BadRequest(payor.nomor_klaim ? `Nomor klaim ${payor.label} belum dibuat (generate_claim_number)` : 'No. SEP belum ada');
  const cfg = await getIntegrasi('EKLAIM');
  const koding = await kodingEfektif(kunjunganId, klaim);
  const dk = efektifkan(await dataKlinisOtomatis(kunjunganId), klaim.data_eklaim);
  const bayi = payor.bayi ? { ...payor, nomor_klaim_ibu: dk.nomor_klaim_ibu, bayi_lahir_status_cd: dk.bayi_lahir_status_cd } : payor;
  if (payor.bayi && !dk.nomor_klaim_ibu) throw Conflict('Jaminan bayi baru lahir: nomor klaim/SEP ibu belum diisi (panel Data klinis E-Klaim)');

  // 1. new_claim (abaikan "Duplikasi nomor SEP" E2007 — klaim sudah pernah dibuat di E-Klaim).
  // Bayi baru lahir tanpa kartu JKN: nomor_kartu = nomor klaim ibu (sama dengan set_claim_data, nomor_kartu_t klaim_ibu).
  // Payor non-JKN tanpa kartu JKN: nomor_kartu = NIK / paspor / KITAS (nomor_kartu_t dikirim di set_claim_data).
  const identitasPasien = { no_kartu: k.no_kartu, no_bpjs: k.no_bpjs, nik: k.nik, jenis_identitas_lain: k.jenis_identitas_lain, no_identitas_lain: k.no_identitas_lain };
  const idtNonJkn = !payor.bayi && String(payor.payor_id) !== '3' && !k.no_kartu && !k.no_bpjs ? nomorKartuEklaim(identitasPasien) : null;
  try {
    await eklaimCall(
      'new_claim',
      eklaimNewClaimData({ ...k, no_sep: sep, ...(payor.bayi && !k.no_kartu && !k.no_bpjs ? { no_kartu: dk.nomor_klaim_ibu } : idtNonJkn ? { no_kartu: idtNonJkn.nomor_kartu } : {}) }),
      { penggunaId: uid },
    );
  } catch (err) {
    if (!isDuplikatSep(err)) throw err;
  }
  // 2. set_claim_data
  // Naik kelas JKN (P2-06): diisi petugas di panel "Selisih naik kelas" (modules/klaim-elektronik/naik-kelas.js).
  // kelas_rawat E-Klaim = HAK kelas peserta bila naik kelas / bed tanpa kode kelas BPJS (VIP/VVIP) — selisih
  // dihitung E-Klaim dari kelas hak ke upgrade_class_class.
  // Bed kelas lebih TINGGI dari hak tanpa data naik kelas (titip kelas karena kamar hak penuh) → tetap
  // diklaim sesuai HAK (kode BPJS: angka kecil = kelas lebih tinggi); bed lebih rendah → kelas bed.
  const bedDiAtasHak = /^[123]$/.test(String(k.kelas_bpjs ?? '')) && /^[123]$/.test(String(k.hak_bpjs ?? '')) && Number(k.kelas_bpjs) < Number(k.hak_bpjs);
  const naik = {
    naik_kelas: klaim.naik_kelas ?? null, naik_kelas_los: klaim.naik_kelas_los, naik_kelas_payor: klaim.naik_kelas_payor, naik_kelas_pct: klaim.naik_kelas_pct,
    ...((klaim.naik_kelas || !k.kelas_bpjs || bedDiAtasHak) && k.hak_bpjs ? { kelas_bpjs: k.hak_bpjs } : {}),
  };
  const dataKlaim = {
    // N2-19: kode_tarif = Konsol Integrasi → turunan klasifikasi RS (kelas JKN A–D + pola tarif) → 'CS'.
    ...eklaimClaimData({ ...k, ...naik, no_sep: sep, icu_los: k.jenis === 'RI' ? Number(dk.icu_los) || 0 : 0 }, koding, await tarifRsEklaim(kunjunganId), { ...cfg.konfigurasi, kode_tarif: (await kodeTarifEklaim()).kode }),
    // N1-08: elemen 5.10.6 (ventilator, persalinan, APGAR, dializer, kantong darah, alteplase) + payor.
    ...eklaimClaimDataTambahan(dk, bayi, identitasPasien),
  };
  await eklaimCall('set_claim_data', dataKlaim, { meta: { nomor_sep: sep }, penggunaId: uid });
  return { k, sep, cfg, koding, payor, dk };
}

/**
 * Input hasil grouping MANUAL — untuk RS yang melakukan grouping langsung di
 * aplikasi E-Klaim (web service E-Klaim belum dihubungkan).
 */
export async function groupingManual(kunjunganId, { kode_grup, deskripsi, tarif_klaim, severity }, user) {
  const klaim = await ensureKlaim(kunjunganId);
  if (!['SIAP', 'GROUPED'].includes(klaim.status)) throw Conflict('Klaim harus berstatus SIAP (audit lolos) sebelum grouping');
  await transaction(async (conn) =>
    ubahStatus(conn, await lockKlaim(conn, klaim.id), 'GROUPED', {
      catatan: `Grouping manual ${kode_grup} (${tarif_klaim})`,
      userId: user.id,
      extra: { ...RESET_GROUPING, grouping_stage: 1, kode_grup, deskripsi_grup: deskripsi ?? null, tarif_klaim, severity: severity ?? String(kode_grup).split('-').pop(), hasil_grouper: JSON.stringify({ manual: true }) },
    }),
  );
}

export async function finalkan(kunjunganId, user) {
  const klaim = await ensureKlaim(kunjunganId);
  // Tagihan RS harus final & bagian BPJS terisi: tarif RS yang dikunci di E-Klaim harus final, dan
  // tanpa piutang BPJS (dibentuk saat tagihan difinalkan) jurnal reklasifikasi & pelunasan klaim
  // GAGAL — dana klaim yang diterima tidak pernah tercatat di buku besar.
  const tg = await queryOne('SELECT status, ditanggung FROM tagihan WHERE kunjungan_id = ?', [kunjunganId]);
  if (!tg || !['FINAL', 'LUNAS'].includes(tg.status)) throw Conflict('Tagihan kunjungan ini belum difinalkan di kasir. Finalkan tagihan (bagian ditanggung BPJS) sebelum memfinalkan klaim.');
  if (!(Number(tg.ditanggung) > 0)) throw Conflict('Bagian ditanggung BPJS pada tagihan masih Rp0 — minta kasir mengisi tanggungan BPJS sebelum memfinalkan klaim.');
  const a = await auditKlaim(kunjunganId, klaim);
  if (!a.lolos) throw Conflict(`Klaim tidak bisa difinalkan: ${a.hasil.filter((h) => !h.ok && h.severity === 'error').map((h) => h.pesan).join('; ')}`);
  if (klaim.status !== 'GROUPED') throw Conflict('Klaim harus di-grouping dahulu');
  const cfg = await getIntegrasi('EKLAIM');
  // N1-06: diagnosis TB (A15–A19) wajib tervalidasi SITB — E-Klaim menolak claim_final (E2066). Mode
  // manual (E-Klaim nonaktif) hanya peringatan di audit, karena validasi dilakukan di aplikasi E-Klaim.
  if (cfg.aktif && (await getPengaturanLanjut()).sitb_wajib && adaDiagnosisTb(await kodingEfektif(kunjunganId, klaim)) && klaim.sitb_status !== 'VALID') {
    throw Conflict('Klaim dengan diagnosis TB (A15–A19) wajib divalidasi nomor register SITB sebelum final (panel SITB)');
  }
  if (cfg.aktif) {
    if (benar(cfg.konfigurasi.idrg)) await eklaimCall('inacbg_grouper_final', { nomor_sep: klaim.no_sep }, { penggunaId: user.id });
    await eklaimCall('claim_final', { nomor_sep: klaim.no_sep, coder_nik: cfg.konfigurasi.coder_nik || '' }, { penggunaId: user.id });
  }
  await transaction(async (conn) => ubahStatus(conn, await lockKlaim(conn, klaim.id), 'FINAL', { catatan: 'Klaim difinalkan', userId: user.id }));
}

/** Kirim ke BPJS (via E-Klaim bila aktif) atau tandai terkirim manual (kolektif). */
export async function kirim(kunjunganId, user, { manual = false } = {}) {
  const klaim = await ensureKlaim(kunjunganId);
  if (!['FINAL', 'PENDING'].includes(klaim.status)) throw Conflict('Hanya klaim FINAL / PENDING yang bisa dikirim');
  const cfg = await getIntegrasi('EKLAIM');
  if (!manual && cfg.aktif) await eklaimCall('send_claim_individual', { nomor_sep: klaim.no_sep }, { penggunaId: user.id });
  await transaction(async (conn) => {
    const kk = await lockKlaim(conn, klaim.id);
    const dariPending = kk.status === 'PENDING';
    await ubahStatus(conn, kk, 'TERKIRIM', { catatan: manual ? 'Ditandai terkirim (kolektif / manual)' : 'Terkirim via E-Klaim', userId: user.id, extra: { tgl_kirim: formatDate() } });
    // N2-01: klaim pending yang dikirim ulang = tanggapan RS atas kasus pending terbuka.
    if (dariPending) await tandaiSengketaDijawab(conn, kk.id, user.id);
  });
}

/** Buka ulang koding (FINAL/PENDING → KODING). Bila E-Klaim aktif, panggil reedit_claim. */
export async function bukaUlang(kunjunganId, alasan, user) {
  const klaim = await ensureKlaim(kunjunganId);
  const cfg = await getIntegrasi('EKLAIM');
  if (klaim.status === 'FINAL' && cfg.aktif) await eklaimCall('reedit_claim', { nomor_sep: klaim.no_sep }, { penggunaId: user.id });
  await transaction(async (conn) => ubahStatus(conn, await lockKlaim(conn, klaim.id), 'KODING', { catatan: `Dibuka ulang: ${alasan}`, userId: user.id }));
}

/**
 * Input hasil verifikasi BPJS. PENDING/DISPUTE → kasus sengketa (N2-01) dengan kategori & tenggat;
 * hasil akhir (LAYAK/TIDAK_LAYAK) menutup kasus yang masih terbuka.
 */
export async function verifikasi(kunjunganId, d, user) {
  const klaim = await ensureKlaim(kunjunganId);
  return transaction(async (conn) => terapkanVerifikasi(conn, await lockKlaim(conn, klaim.id), { ...d, sumber: 'MANUAL' }, user.id));
}

/**
 * Terapkan satu hasil verifikasi pada klaim yang SUDAH dikunci (dipakai input manual & impor massal).
 * @param {object} kk baris klaim (FOR UPDATE)
 * @param {{ status:string, catatan?:string, nominal_disetujui?:number|null, tanggal:string, kategori?:string, sumber?:'MANUAL'|'IMPOR' }} d
 */
export async function terapkanVerifikasi(conn, kk, { status, catatan, nominal_disetujui, tanggal, kategori, sumber = 'MANUAL' }, userId) {
  if (tanggal && tanggal > formatDate()) throw BadRequest('Tanggal verifikasi tidak boleh melebihi hari ini');
  if (status === 'LAYAK' && nominal_disetujui != null && kk.tarif_klaim != null && Number(nominal_disetujui) > Number(kk.tarif_klaim) * 10) {
    // Pengaman salah ketik (mis. 2.156.000 untuk tarif 215.600) — nilai sebesar ini hampir pasti keliru.
    throw BadRequest(`Nominal disetujui ${Number(nominal_disetujui).toLocaleString('id-ID')} tidak wajar (>10× tarif klaim ${Number(kk.tarif_klaim).toLocaleString('id-ID')})`);
  }
  await ubahStatus(conn, kk, status, {
    catatan,
    userId,
    extra: { catatan_verifikator: catatan ?? null, tgl_verifikasi: tanggal, nominal_disetujui: status === 'LAYAK' ? nominal_disetujui ?? kk.tarif_klaim : null },
  });
  await catatSengketaVerifikasi(conn, kk, { status, kategori, alasan: catatan ?? null, tanggal: tanggal ?? formatDate(), sumber }, userId);
}

/** Catat pembayaran BPJS untuk banyak klaim (satu transfer). */
export async function bayarKolektif({ items, tanggal }, user) {
  if (new Set(items.map((i) => Number(i.kunjungan_id))).size !== items.length) throw BadRequest('Satu klaim hanya boleh muncul sekali dalam pembayaran kolektif');
  // Tanggal bayar di masa depan → jurnal pelunasan masuk periode yang belum terjadi.
  if (tanggal > formatDate()) throw BadRequest('Tanggal bayar tidak boleh melebihi hari ini');
  return transaction(async (conn) => {
    const out = [];
    for (const it of items) {
      const k = await queryOne('SELECT * FROM klaim WHERE kunjungan_id = ? FOR UPDATE', [it.kunjungan_id], conn);
      if (!k) throw NotFound(`Klaim kunjungan ${it.kunjungan_id}`);
      // Klaim yang sudah menerima cicilan lewat Penerimaan Klaim BPJS (akuntansi) dilunasi di sana juga —
      // pelunasan di sini akan membukukan nominal penuh ke kas lagi (cicilan terhitung dua kali).
      const cicil = await queryOne('SELECT COUNT(*) AS n FROM klaim_penerimaan_rinci WHERE klaim_id = ? AND batal = 0', [k.id], conn);
      if (Number(cicil.n)) throw Conflict(`Klaim kunjungan ${it.kunjungan_id} sudah menerima cicilan — catat pelunasannya di Akuntansi → Penerimaan Klaim BPJS`);
      // BPJS membayar sebesar nominal yang DISETUJUI verifikator; lebih dari itu hampir pasti salah ketik
      // (kelebihannya akan dibukukan sebagai "selisih klaim" positif secara diam-diam).
      const batas = k.nominal_disetujui ?? k.tarif_klaim;
      if (batas != null && Math.round(Number(it.nominal) * 100) > Math.round(Number(batas) * 100)) {
        throw BadRequest(`Nominal dibayar ${Number(it.nominal).toLocaleString('id-ID')} melebihi nominal disetujui ${Number(batas).toLocaleString('id-ID')} (klaim kunjungan ${it.kunjungan_id})`);
      }
      if (k.tgl_verifikasi && tanggal < String(k.tgl_verifikasi).slice(0, 10)) {
        throw BadRequest(`Tanggal bayar tidak boleh sebelum tanggal verifikasi (${String(k.tgl_verifikasi).slice(0, 10)})`);
      }
      await ubahStatus(conn, k, 'DIBAYAR', { catatan: `Dibayar ${it.nominal}`, userId: user.id, extra: { tgl_bayar: tanggal, nominal_dibayar: it.nominal } });
      out.push(k.id);
    }
    return { jumlah: out.length };
  });
}

// ---- Aging & metrik ----------------------------------------------------------
/**
 * Klasifikasi umur satu klaim (fungsi murni — diuji di tests/klaim-jkn-lanjut.test.js).
 * @param {{ waktu_selesai:string, status:string, tarif_rs?:number }} r
 * @param {string} today YYYY-MM-DD
 */
export function klasifikasiAging(r, today, pg, lj) {
  const pulang = String(r.waktu_selesai).slice(0, 10);
  const hk = hariKerja(pulang, today);
  const sisa = pg.batas_kirim_hari_kerja - hk;
  const pending = r.status === 'PENDING';
  const tglKedaluwarsa = tambahBulan(pulang, lj.kedaluwarsa_bulan);
  const sisaKd = selisihHari(today, tglKedaluwarsa);
  const statusKd = pending ? null : sisaKd < 0 ? 'KEDALUWARSA' : sisaKd <= lj.peringatan_kedaluwarsa_hari ? 'HAMPIR_KEDALUWARSA' : null;
  return {
    ...r,
    tarif_rs: Number(r.tarif_rs ?? 0),
    hari_kerja: hk,
    sisa_hari_kerja: sisa,
    kategori: sisa < 0 ? 'TERLAMBAT' : sisa <= pg.peringatan_hari_kerja ? 'MENDEKATI' : 'AMAN',
    tgl_kedaluwarsa: pending ? null : tglKedaluwarsa,
    sisa_hari_kedaluwarsa: pending ? null : sisaKd,
    status_kedaluwarsa: statusKd,
  };
}

/**
 * Umur klaim belum terkirim.
 *  - Batas kirim (hari kerja sejak pulang, pengaturan `klaim`): TERLAMBAT / MENDEKATI / AMAN.
 *  - Kedaluwarsa (N1-01, Perpres 82/2018): klaim yang belum diajukan > 6 bulan sejak pelayanan selesai
 *    tidak dapat ditagihkan lagi → KEDALUWARSA; ≤ 30 hari sebelum tanggal itu → HAMPIR_KEDALUWARSA.
 *    Dahulu kunjungan > 180 hari disaring keluar sehingga klaim kedaluwarsa hilang tanpa peringatan.
 *    PENDING sudah pernah diajukan → tidak dinilai kedaluwarsa (tetap ikut hitungan batas kirim).
 */
export async function aging() {
  const [pg, lj] = await Promise.all([getPengaturanKlaim(), getPengaturanLanjut()]);
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.jenis, k.no_sep, k.waktu_selesai, p.nama AS pasien_nama, p.no_rm, COALESCE(kl.status, 'DRAFT') AS status,
            COALESCE(kl.tarif_rs, (SELECT t.total - t.diskon FROM tagihan t WHERE t.kunjungan_id = k.id), 0) AS tarif_rs, kl.tarif_klaim
       FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id AND pj.jenis = 'BPJS' JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN klaim kl ON kl.kunjungan_id = k.id
      WHERE k.status = 'SELESAI' AND k.waktu_selesai IS NOT NULL AND COALESCE(kl.status, 'DRAFT') IN ('DRAFT','KODING','SIAP','GROUPED','FINAL','PENDING')
      ORDER BY k.waktu_selesai`,
  );
  const today = formatDate();
  const items = rows.map((r) => klasifikasiAging(r, today, pg, lj));
  const ringkas = { TERLAMBAT: 0, MENDEKATI: 0, AMAN: 0, KEDALUWARSA: 0, HAMPIR_KEDALUWARSA: 0 };
  const nilai = { KEDALUWARSA: 0, HAMPIR_KEDALUWARSA: 0 };
  for (const i of items) {
    ringkas[i.kategori]++;
    if (i.status_kedaluwarsa) {
      ringkas[i.status_kedaluwarsa]++;
      nilai[i.status_kedaluwarsa] += i.tarif_rs;
    }
  }
  const bucket = { '0-3': 0, '4-7': 0, '8-10': 0, '>10': 0 };
  for (const i of items) bucket[i.hari_kerja <= 3 ? '0-3' : i.hari_kerja <= 7 ? '4-7' : i.hari_kerja <= 10 ? '8-10' : '>10']++;
  // Urutan perhatian: kedaluwarsa → hampir kedaluwarsa → lewat batas kirim → mendekati.
  const prioritas = (i) => (i.status_kedaluwarsa === 'KEDALUWARSA' ? 0 : i.status_kedaluwarsa === 'HAMPIR_KEDALUWARSA' ? 1 : i.kategori === 'TERLAMBAT' ? 2 : 3);
  const perhatian = items.filter((i) => i.kategori !== 'AMAN' || i.status_kedaluwarsa).sort((a, b) => prioritas(a) - prioritas(b) || String(a.waktu_selesai).localeCompare(String(b.waktu_selesai)));
  return {
    pengaturan: { ...pg, kedaluwarsa_bulan: lj.kedaluwarsa_bulan, peringatan_kedaluwarsa_hari: lj.peringatan_kedaluwarsa_hari },
    ringkas,
    nilai,
    bucket,
    items: perhatian.slice(0, 200),
    total_perhatian: perhatian.length,
  };
}

/**
 * Metrik klaim periode: jumlah per status, nilai, pending rate, rerata tarif & proporsi severity.
 * Catatan: CMI sesungguhnya = rerata bobot relatif (cost weight) grup INA-CBG/iDRG; tabel bobot
 * tidak tersedia di SIMRS, jadi ditampilkan PROKSI: indeks tarif = rerata tarif klaim periode ÷
 * rerata tarif klaim 12 bulan terakhir.
 */
export async function metrik({ dari, sampai }) {
  const [s] = await query(
    `SELECT COUNT(*) AS total,
            SUM(kl.status IN ('TERKIRIM','LAYAK','PENDING','DISPUTE','TIDAK_LAYAK','DIBAYAR')) AS terkirim,
            SUM(kl.status = 'PENDING') AS pending, SUM(kl.status = 'DISPUTE') AS dispute, SUM(kl.status = 'TIDAK_LAYAK') AS tidak_layak,
            SUM(kl.status = 'DIBAYAR') AS dibayar, AVG(kl.tarif_klaim) AS rerata_tarif,
            SUM(kl.tarif_rs) AS total_tarif_rs, SUM(kl.tarif_klaim) AS total_tarif_klaim, SUM(kl.nominal_dibayar) AS total_dibayar,
            SUM(kl.severity IN ('II','III')) AS sev_tinggi, SUM(kl.severity IS NOT NULL) AS sev_ada
       FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id
      WHERE k.waktu_selesai >= ? AND k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)`,
    [dari, sampai],
  );
  const [ref] = await query('SELECT AVG(kl.tarif_klaim) AS r FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id WHERE k.waktu_selesai >= DATE_SUB(CURDATE(), INTERVAL 12 MONTH) AND kl.tarif_klaim IS NOT NULL');
  // SUM()/AVG() bernilai NULL bila periode tanpa klaim → normalkan ke angka (UI menampilkan
  // "null klaim terkirim" sebelumnya). mysql2 juga mengembalikan DECIMAL sebagai string.
  const angka = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Number(v ?? 0)]));
  const terkirim = angka.terkirim;
  return {
    ...angka,
    pending_rate: terkirim ? Number(s.pending ?? 0) / terkirim : 0,
    proporsi_severity_tinggi: Number(s.sev_ada) ? Number(s.sev_tinggi) / Number(s.sev_ada) : 0,
    indeks_tarif_proksi_cmi: ref?.r ? Number(s.rerata_tarif ?? 0) / Number(ref.r) : null,
    selisih_tarif: Number(s.total_tarif_klaim ?? 0) - Number(s.total_tarif_rs ?? 0),
  };
}
