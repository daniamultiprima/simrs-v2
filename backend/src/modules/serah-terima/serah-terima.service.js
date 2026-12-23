/**
 * SERAH TERIMA DINAS SBAR — alur per pasien per shift:
 *
 *   (belum ada) ──simpan draf──► DRAF ──serahkan──► DISERAHKAN ──terima (akun penerima + kata sandi)──► DITERIMA
 *                                 ▲                     │  tarik (penyerah) / kembalikan (penerima + alasan)
 *                                 └─────────────────────┘
 *
 *  - Data otomatis RME (sbar.data.js) disusun ulang setiap kali dibuka selama DRAF; saat DISERAHKAN
 *    cuplikannya DIBEKUKAN (data_otomatis) + hash SHA-256 isi (integritas).
 *  - "Tanda tangan" penerima = autentikasi ulang akun penerima (username + kata sandi) di perangkat
 *    yang sama — pola yang sama dengan konfirmasi kata sandi akun (auth.checkPassword) & penguncian
 *    akun setelah gagal berulang (kebijakan keamanan RS). Penerima WAJIB berbeda dari penyerah
 *    dan memiliki izin serah_terima.terima serta akses ke ruang tersebut.
 *  - Setelah DITERIMA, catatan TERKUNCI (409); koreksi hanya lewat adendum.
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { canonicalJson } from '../../core/audit.js';
import { hasPermission } from '../../config/permissions.js';
import { loadUser } from '../../middlewares/auth.js';
import { getKebijakan } from '../auth/password-policy.js';
import { checkPassword } from '../auth/auth.service.js';
import { kunjunganAkses, assertUnitDiizinkan } from '../klinis-common/akses.js';
import { isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { formatDateTime } from '../../utils/date.js';
import { fmtDt, susunDrafSbar } from './sbar.calc.js';
import { kumpulkanDataSbar } from './sbar.data.js';
import { getUnitPelayanan, resolveShift } from './shift.service.js';

export const STATUS_AKTIF_KUNJUNGAN = ['MENUNGGU', 'TRIASE', 'DILAYANI'];
const SBAR = ['situation', 'background', 'assessment', 'recommendation'];

const SELECT_ST = `
  SELECT st.*, DATE_FORMAT(st.tanggal, '%Y-%m-%d') AS tanggal, s.nama AS shift_nama, s2.nama AS shift_tujuan_nama, u.nama AS unit_nama,
         us.nama AS penyerah_nama, ${NAMA_NAKES_SQL('ns')} AS penyerah_nakes, ut.nama AS penerima_nama, ${NAMA_NAKES_SQL('nt')} AS penerima_nakes
    FROM serah_terima st
    JOIN sdm_shift s ON s.id = st.shift_id
    LEFT JOIN sdm_shift s2 ON s2.id = st.shift_tujuan_id
    JOIN unit u ON u.id = st.unit_id
    LEFT JOIN pengguna us ON us.id = st.diserahkan_oleh
    LEFT JOIN nakes ns ON ns.id = st.diserahkan_nakes_id
    LEFT JOIN pengguna ut ON ut.id = st.diterima_oleh
    LEFT JOIN nakes nt ON nt.id = st.diterima_nakes_id`;

/** Hash isi yang diserahkan. data_otomatis dinormalisasi lewat JSON (sama dengan bentuknya setelah disimpan di kolom JSON). */
const hashIsi = (row, dataOtomatis) =>
  crypto
    .createHash('sha256')
    .update(canonicalJson({ ...Object.fromEntries(SBAR.map((k) => [k, row[k] ?? null])), catatan: row.catatan ?? null, data_otomatis: JSON.parse(JSON.stringify(dataOtomatis ?? null)) }))
    .digest('hex');
const bolehRahasia = (user) => hasPermission(user.izin, 'akses.rahasia');

async function getSt(id, conn, kunci = false) {
  const st = await queryOne(`SELECT * FROM serah_terima WHERE id = ?${kunci ? ' FOR UPDATE' : ''}`, [id], conn);
  if (!st) throw NotFound('Serah terima');
  return st;
}

export async function detailSt(id) {
  const st = await queryOne(`${SELECT_ST} WHERE st.id = ?`, [id]);
  if (!st) throw NotFound('Serah terima');
  const adendum = await query(
    `SELECT a.id, a.isi, a.created_at, u.nama AS penulis_nama, ${NAMA_NAKES_SQL('n')} AS penulis_nakes
       FROM serah_terima_adendum a JOIN pengguna u ON u.id = a.created_by LEFT JOIN nakes n ON n.id = a.nakes_id
      WHERE a.serah_terima_id = ? ORDER BY a.id`,
    [id],
  );
  return { ...st, adendum };
}

// =============================================================================
// DAFTAR RUANG
// =============================================================================
/** Pasien ruang pada shift: pasien aktif di ruang + pasien yang sudah punya catatan serah terima shift itu. */
export async function daftarRuang(user, { unitId, tanggal, shiftId }) {
  assertUnitDiizinkan(user, unitId);
  const unit = await getUnitPelayanan(unitId);
  const sh = await resolveShift(tanggal, shiftId, { bolehMendatang: true });
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.jenis, k.status AS kunjungan_status, p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama,
            p.jenis_kelamin, p.tanggal_lahir, p.is_rahasia, CONCAT(km.nama, ' / ', tt.kode) AS bed_nama,
            st.id AS serah_terima_id, st.status, st.diserahkan_at, st.diterima_at, us.nama AS penyerah_nama, ut.nama AS penerima_nama,
            kp.kategori AS ketergantungan,
            (SELECT tv.skor_ews FROM tanda_vital tv WHERE tv.kunjungan_id = k.id AND tv.deleted_at IS NULL ORDER BY tv.waktu DESC, tv.id DESC LIMIT 1) AS news2_skor
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
       LEFT JOIN serah_terima st ON st.kunjungan_id = k.id AND st.tanggal = ? AND st.shift_id = ?
       LEFT JOIN pengguna us ON us.id = st.diserahkan_oleh
       LEFT JOIN pengguna ut ON ut.id = st.diterima_oleh
       LEFT JOIN ketergantungan_pasien kp ON kp.kunjungan_id = k.id AND kp.tanggal = ? AND kp.shift_id = ?
      WHERE (k.unit_id = ? AND k.status IN (?) AND k.jenis IN ('RI','IGD')) OR st.unit_id = ?
      ORDER BY bed_nama IS NULL, bed_nama, p.nama`,
    [tanggal, shiftId, tanggal, shiftId, unitId, STATUS_AKTIF_KUNJUNGAN, unitId],
  );
  const lihatRahasia = bolehRahasia(user);
  const pasien = rows.map((r) => {
    const rahasia = Boolean(r.is_rahasia) && !lihatRahasia;
    return {
      ...r,
      is_rahasia: Boolean(r.is_rahasia),
      // Pasien rahasia: identitas disamarkan di daftar; detail SBAR tetap lewat aturan akses (break-the-glass).
      pasien_nama: rahasia ? 'Pasien rahasia' : r.pasien_nama,
      tanggal_lahir: rahasia ? null : r.tanggal_lahir,
      status: r.status ?? 'BELUM',
      news2_skor: r.news2_skor == null ? null : Number(r.news2_skor),
    };
  });
  const hitung = (s) => pasien.filter((p) => p.status === s).length;
  return {
    unit,
    shift: { ...sh.shift, tanggal, mulai: fmtDt(sh.mulai), selesai: fmtDt(sh.selesai), berikut: sh.berikut ? { shift_id: sh.berikut.shift_id, tanggal: sh.berikut.tanggal, nama: sh.shifts.find((s) => Number(s.shift_id) === sh.berikut.shift_id)?.nama ?? null } : null },
    ringkasan: { total: pasien.length, belum: hitung('BELUM'), draf: hitung('DRAF'), diserahkan: hitung('DISERAHKAN'), diterima: hitung('DITERIMA') },
    pasien,
  };
}

// =============================================================================
// PER KUNJUNGAN
// =============================================================================
async function dataOtomatis(k, sh) {
  return kumpulkanDataSbar(k, { mulai: sh.mulai, selesai: sh.selesai }, sh.berikut ? { mulai: sh.berikut.mulai, selesai: sh.berikut.selesai } : null);
}

export async function detailKunjungan(req, kunjunganId, { tanggal, shiftId }) {
  const k = await kunjunganAkses(req, kunjunganId, 'BACA');
  const sh = await resolveShift(tanggal, shiftId, { bolehMendatang: true });
  const row = await queryOne('SELECT id FROM serah_terima WHERE kunjungan_id = ? AND tanggal = ? AND shift_id = ?', [k.id, tanggal, shiftId]);
  const st = row ? await detailSt(row.id) : null;
  // Setelah diserahkan: tampilkan cuplikan beku (yang benar-benar diserahkan), bukan data terkini.
  const otomatis = st && st.status !== 'DRAF' && st.data_otomatis ? st.data_otomatis : await dataOtomatis(k, sh);
  return {
    kunjungan: { id: k.id, no_registrasi: k.no_registrasi, no_rm: k.no_rm, pasien_nama: k.pasien_nama, jenis: k.jenis, status: k.status, unit_id: k.unit_id },
    shift: { ...sh.shift, tanggal, mulai: fmtDt(sh.mulai), selesai: fmtDt(sh.selesai) },
    serah_terima: st,
    otomatis,
    draf: susunDrafSbar(otomatis),
  };
}

function assertBisaDiserahterimakan(k) {
  if (!['RI', 'IGD'].includes(k.jenis)) throw ValidationError({ kunjungan_id: 'Serah terima dinas hanya untuk pasien rawat inap / IGD' });
  if (!STATUS_AKTIF_KUNJUNGAN.includes(k.status)) throw Conflict('Pasien sudah pulang / kunjungan tidak aktif — serah terima dinas tidak dapat dibuat');
}

/** Buat/ubah draf SBAR (upsert per kunjungan + tanggal + shift). */
export async function simpanDraf(req, kunjunganId, b) {
  const sh = await resolveShift(b.tanggal, b.shift_id);
  return transaction(async (conn) => {
    const k = await kunjunganAkses(req, kunjunganId, 'TULIS', conn);
    assertBisaDiserahterimakan(k);
    const ada = await queryOne('SELECT id, status FROM serah_terima WHERE kunjungan_id = ? AND tanggal = ? AND shift_id = ? FOR UPDATE', [k.id, b.tanggal, b.shift_id], conn);
    const isi = [...SBAR, 'catatan'].map((c) => b[c] ?? null);
    if (ada) {
      if (ada.status !== 'DRAF') throw Conflict(ada.status === 'DITERIMA' ? 'Serah terima sudah diterima dan terkunci — gunakan adendum' : 'Serah terima sudah diserahkan — tarik kembali dahulu untuk mengubah');
      await query(`UPDATE serah_terima SET ${[...SBAR, 'catatan'].map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...isi, ada.id], conn);
      return { id: ada.id, baru: false };
    }
    try {
      const r = await query(
        `INSERT INTO serah_terima (kunjungan_id, pasien_id, unit_id, tanggal, shift_id, shift_tujuan_id, mulai_shift, selesai_shift, ${[...SBAR, 'catatan'].join(', ')}, dibuat_oleh)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [k.id, k.pasien_id, k.unit_id, b.tanggal, b.shift_id, sh.berikut?.shift_id ?? null, fmtDt(sh.mulai), fmtDt(sh.selesai), ...isi, req.user.id],
        conn,
      );
      return { id: r.insertId, baru: true };
    } catch (e) {
      if (e?.code === 'ER_DUP_ENTRY') throw Conflict('Draf serah terima pasien ini baru saja dibuat petugas lain — muat ulang halaman');
      throw e;
    }
  });
}

/** DRAF → DISERAHKAN: susun ulang data otomatis, isi bagian SBAR yang kosong dari draf otomatis, bekukan. */
export async function serahkan(req, id) {
  return transaction(async (conn) => {
    const st = await getSt(id, conn, true);
    const k = await kunjunganAkses(req, st.kunjungan_id, 'TULIS', conn);
    if (st.status !== 'DRAF') throw Conflict(st.status === 'DITERIMA' ? 'Serah terima sudah diterima dan terkunci' : 'Serah terima sudah diserahkan');
    assertBisaDiserahterimakan(k);
    const sh = await resolveShift(st.tanggal, st.shift_id);
    const otomatis = await dataOtomatis(k, sh);
    const draf = susunDrafSbar(otomatis);
    const isi = Object.fromEntries(SBAR.map((c) => [c, String(st[c] ?? '').trim() ? st[c] : draf[c]]));
    isi.catatan = st.catatan;
    const hash = hashIsi(isi, otomatis);
    await query(
      `UPDATE serah_terima SET ${SBAR.map((c) => `${c} = ?`).join(', ')}, data_otomatis = ?, hash_isi = ?, status = 'DISERAHKAN',
              diserahkan_oleh = ?, diserahkan_nakes_id = ?, diserahkan_at = NOW(), shift_tujuan_id = ? WHERE id = ?`,
      [...SBAR.map((c) => isi[c]), JSON.stringify(otomatis), hash, req.user.id, req.user.nakesId ?? null, sh.berikut?.shift_id ?? null, id],
      conn,
    );
    return { id, kunjungan_id: k.id, unit_id: st.unit_id };
  });
}

/** DISERAHKAN → DRAF oleh penyerah sendiri (sebelum diterima). */
export async function tarik(req, id) {
  return transaction(async (conn) => {
    const st = await getSt(id, conn, true);
    await kunjunganAkses(req, st.kunjungan_id, 'BACA', conn);
    if (st.status !== 'DISERAHKAN') throw Conflict(st.status === 'DITERIMA' ? 'Serah terima sudah diterima dan terkunci' : 'Serah terima belum diserahkan');
    if (Number(st.diserahkan_oleh) !== Number(req.user.id)) throw Forbidden('Hanya petugas penyerah yang dapat menarik kembali serah terima');
    await query("UPDATE serah_terima SET status = 'DRAF', data_otomatis = NULL, hash_isi = NULL, diserahkan_oleh = NULL, diserahkan_nakes_id = NULL, diserahkan_at = NULL WHERE id = ?", [id], conn);
    return { id, unit_id: st.unit_id };
  });
}

/** DISERAHKAN → DRAF oleh calon penerima (data tidak lengkap/tidak sesuai) dengan alasan. */
export async function kembalikan(req, id, alasan) {
  return transaction(async (conn) => {
    const st = await getSt(id, conn, true);
    await kunjunganAkses(req, st.kunjungan_id, 'BACA', conn);
    if (st.status !== 'DISERAHKAN') throw Conflict(st.status === 'DITERIMA' ? 'Serah terima sudah diterima dan terkunci' : 'Serah terima belum diserahkan');
    if (Number(st.diserahkan_oleh) === Number(req.user.id)) throw Forbidden('Penyerah tidak dapat mengembalikan serah terimanya sendiri — gunakan "Tarik kembali"');
    await query(
      "UPDATE serah_terima SET status = 'DRAF', data_otomatis = NULL, hash_isi = NULL, diserahkan_oleh = NULL, diserahkan_nakes_id = NULL, diserahkan_at = NULL, dikembalikan_alasan = ? WHERE id = ?",
      [alasan, id],
      conn,
    );
    return { id, unit_id: st.unit_id };
  });
}

// =============================================================================
// VERIFIKASI PENERIMA (tanda tangan = autentikasi ulang akun)
// =============================================================================
const SALAH = () => ValidationError({ password: 'Username atau kata sandi penerima salah' });
let hashTiruan = null;

/**
 * Verifikasi akun penerima. Gagal berulang mengunci akun sesuai kebijakan keamanan (sama dengan login).
 * @returns {Promise<object>} pengguna (loadUser)
 */
export async function verifikasiPenerima({ username, password }, unitId) {
  const row = await queryOne('SELECT id, aktif, terkunci_sampai FROM pengguna WHERE username = ? AND deleted_at IS NULL', [String(username).trim()]);
  if (!row) {
    // Samakan waktu respons dengan username yang ada (cegah menebak username).
    hashTiruan ??= await bcrypt.hash('serah-terima-tiruan', 12);
    await bcrypt.compare(String(password), hashTiruan);
    throw SALAH();
  }
  if (row.terkunci_sampai && new Date(String(row.terkunci_sampai).replace(' ', 'T')) > new Date()) {
    throw new AppError(423, 'LOCKED', 'Akun penerima terkunci sementara karena terlalu banyak salah kata sandi');
  }
  if (!(await checkPassword(row.id, password))) {
    const { maks_gagal_login: MAKS, kunci_menit: MENIT } = await getKebijakan();
    await query(
      `UPDATE pengguna SET terkunci_sampai = IF(gagal_login + 1 >= ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), NULL),
              gagal_login = IF(gagal_login + 1 >= ?, 0, gagal_login + 1) WHERE id = ?`,
      [MAKS, MENIT, MAKS, row.id],
    );
    throw SALAH();
  }
  if (!row.aktif) throw SALAH();
  await query('UPDATE pengguna SET gagal_login = 0 WHERE id = ? AND gagal_login > 0', [row.id]);
  const u = await loadUser(row.id);
  if (!u || !hasPermission(u.izin, 'serah_terima.terima')) throw ValidationError({ username: 'Akun penerima tidak berwenang menerima serah terima dinas' });
  if (isUnitRestricted(u) && !u.unitIds.map(Number).includes(Number(unitId))) throw ValidationError({ username: 'Ruangan ini bukan unit kerja akun penerima' });
  return u;
}

async function terimaSatu(req, id, penerima, catatan, harap) {
  return transaction(async (conn) => {
    const st = await getSt(id, conn, true);
    await kunjunganAkses(req, st.kunjungan_id, 'BACA', conn);
    if (harap && (Number(st.unit_id) !== Number(harap.unitId) || st.tanggal !== harap.tanggal || Number(st.shift_id) !== Number(harap.shiftId))) {
      throw ValidationError({ ids: 'Catatan serah terima bukan dari ruang/shift yang dipilih' });
    }
    if (st.status !== 'DISERAHKAN') throw Conflict(st.status === 'DITERIMA' ? 'Serah terima sudah diterima dan terkunci' : 'Serah terima belum diserahkan');
    if (Number(st.diserahkan_oleh) === Number(penerima.id)) throw ValidationError({ username: 'Penerima harus petugas yang berbeda dari penyerah' });
    // Integritas: isi yang diterima harus sama persis dengan yang diserahkan.
    if (hashIsi(st, st.data_otomatis) !== st.hash_isi) throw Conflict('Isi serah terima berubah setelah diserahkan — minta penyerah menarik & menyerahkan ulang');
    await query(
      "UPDATE serah_terima SET status = 'DITERIMA', diterima_oleh = ?, diterima_nakes_id = ?, diterima_at = NOW(), metode_verifikasi = 'KATA_SANDI', catatan_penerima = ? WHERE id = ?",
      [penerima.id, penerima.nakesId ?? null, catatan ?? null, id],
      conn,
    );
    return { id, kunjungan_id: st.kunjungan_id, unit_id: st.unit_id };
  });
}

export async function terima(req, id, b) {
  const st = await getSt(id);
  const penerima = await verifikasiPenerima(b, st.unit_id);
  const r = await terimaSatu(req, id, penerima, b.catatan_penerima);
  return { ...r, penerima: { id: penerima.id, nama: penerima.nama } };
}

/** Terima beberapa serah terima satu ruang/shift sekaligus dengan SATU verifikasi akun penerima. */
export async function terimaRuang(req, b) {
  assertUnitDiizinkan(req.user, b.unit_id);
  const penerima = await verifikasiPenerima(b, b.unit_id);
  const diterima = [];
  const gagal = [];
  for (const id of [...new Set(b.ids)]) {
    try {
      diterima.push(await terimaSatu(req, id, penerima, b.catatan_penerima, { unitId: b.unit_id, tanggal: b.tanggal, shiftId: b.shift_id }));
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      gagal.push({ id, pesan: e.details ? Object.values(e.details).join('; ') : e.message });
    }
  }
  return { diterima, gagal, penerima: { id: penerima.id, nama: penerima.nama } };
}

/**
 * Serahkan massal satu ruang/shift: pasien aktif tanpa catatan dibuatkan draf otomatis, lalu semua
 * DRAF diserahkan. Pasien yang tidak dapat diakses (rahasia/bukan unit) dilewati dengan alasan.
 */
export async function serahkanRuang(req, b) {
  assertUnitDiizinkan(req.user, b.unit_id);
  await getUnitPelayanan(b.unit_id);
  await resolveShift(b.tanggal, b.shift_id);
  const filter = b.kunjungan_ids?.length ? 'AND k.id IN (?)' : '';
  const pasien = await query(
    `SELECT k.id, st.id AS st_id, st.status FROM kunjungan k
       LEFT JOIN serah_terima st ON st.kunjungan_id = k.id AND st.tanggal = ? AND st.shift_id = ?
      WHERE k.unit_id = ? AND k.status IN (?) AND k.jenis IN ('RI','IGD') ${filter}`,
    [b.tanggal, b.shift_id, b.unit_id, STATUS_AKTIF_KUNJUNGAN, ...(filter ? [b.kunjungan_ids] : [])],
  );
  const diserahkan = [];
  const dilewati = [];
  for (const p of pasien) {
    if (p.status && p.status !== 'DRAF') continue;
    try {
      const stId = p.st_id ?? (await simpanDraf(req, p.id, { tanggal: b.tanggal, shift_id: b.shift_id })).id;
      diserahkan.push(await serahkan(req, stId));
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      dilewati.push({ kunjungan_id: p.id, pesan: e.message });
    }
  }
  return { diserahkan, dilewati };
}

export async function tambahAdendum(req, id, isi) {
  return transaction(async (conn) => {
    const st = await getSt(id, conn, true);
    await kunjunganAkses(req, st.kunjungan_id, 'TULIS', conn);
    if (st.status !== 'DITERIMA') throw Conflict('Adendum hanya untuk serah terima yang sudah diterima — ubah draf secara langsung');
    const r = await query('INSERT INTO serah_terima_adendum (serah_terima_id, isi, nakes_id, created_by) VALUES (?, ?, ?, ?)', [id, isi, req.user.nakesId ?? null, req.user.id], conn);
    return { id: r.insertId, serah_terima_id: id, kunjungan_id: st.kunjungan_id };
  });
}

/** Lembar serah terima satu ruang/shift (cetak). Pasien yang tidak dapat diakses ditampilkan terbatas. */
export async function lembarRuang(req, { unitId, tanggal, shiftId }) {
  assertUnitDiizinkan(req.user, unitId);
  const unit = await getUnitPelayanan(unitId);
  const sh = await resolveShift(tanggal, shiftId, { bolehMendatang: true });
  const ids = await query(
    `SELECT st.id, st.kunjungan_id FROM serah_terima st LEFT JOIN kunjungan k ON k.id = st.kunjungan_id
      LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id LEFT JOIN kamar km ON km.id = tt.kamar_id
      WHERE st.unit_id = ? AND st.tanggal = ? AND st.shift_id = ? AND st.status <> 'DRAF' ORDER BY km.nama, tt.kode, st.id`,
    [unitId, tanggal, shiftId],
  );
  const items = [];
  for (const r of ids) {
    try {
      await kunjunganAkses(req, r.kunjungan_id, 'BACA');
      items.push(await detailSt(r.id));
    } catch (e) {
      if (!(e instanceof AppError) || e.status !== 403) throw e;
      items.push({ id: r.id, terbatas: true, pesan: e.message });
    }
  }
  return { unit, shift: { ...sh.shift, tanggal, mulai: fmtDt(sh.mulai), selesai: fmtDt(sh.selesai) }, dicetak_at: formatDateTime(), items };
}
