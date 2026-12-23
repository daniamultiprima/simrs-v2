/**
 * PENYAMARAN DATA PRIBADI (data masking) — UU 27/2022 PDP, prinsip minimisasi.
 *
 * Di layar DAFTAR (tabel), NIK / No. BPJS / No. HP / email / alamat disamarkan
 * bagi pengguna yang tidak punya izin `akses.lihat_lengkap`. Pencarian tetap
 * bisa memakai nomor lengkap (dilakukan di server), hanya tampilannya disamarkan.
 * Data lengkap tersedia di halaman DETAIL (yang tercatat di log akses).
 */
import { hasPermission } from '../config/permissions.js';

/** "1207231008960004" → "1207••••••••0004" */
export function maskDigits(v, head = 4, tail = 4) {
  if (v == null || v === '') return v;
  const s = String(v);
  if (s.length <= head + tail) return '•'.repeat(s.length);
  return `${s.slice(0, head)}${'•'.repeat(s.length - head - tail)}${s.slice(-tail)}`;
}

/** "budi.santoso@gmail.com" → "b•••@gmail.com" */
export function maskEmail(v) {
  if (!v) return v;
  const [user, domain] = String(v).split('@');
  return domain ? `${user.slice(0, 1)}•••@${domain}` : '•••';
}

/** Alamat: tampilkan 12 karakter pertama saja. */
export function maskAlamat(v) {
  if (!v) return v;
  const s = String(v);
  return s.length > 12 ? `${s.slice(0, 12)}…` : s;
}

/** Apakah pengguna boleh melihat data pribadi lengkap di daftar? */
export const bolehLihatLengkap = (user) => hasPermission(user?.izin, 'akses.lihat_lengkap');

const RULES = {
  nik: (v) => maskDigits(v),
  no_bpjs: (v) => maskDigits(v, 3, 3),
  no_kartu: (v) => maskDigits(v, 3, 3),
  no_hp: (v) => maskDigits(v, 4, 3),
  pasien_no_hp: (v) => maskDigits(v, 4, 3),
  email: (v) => maskEmail(v),
  alamat: (v) => maskAlamat(v),
  pasien_alamat: (v) => maskAlamat(v),
};

/**
 * Samarkan field pribadi pada satu baris / array baris bila pengguna tidak berhak.
 * @template T
 * @param {T} rows
 * @param {object} user req.user
 * @returns {T}
 */
export function maskPribadi(rows, user) {
  if (bolehLihatLengkap(user)) return rows;
  const one = (r) => {
    if (!r || typeof r !== 'object') return r;
    const out = { ...r };
    for (const [k, fn] of Object.entries(RULES)) if (k in out) out[k] = fn(out[k]);
    return out;
  };
  return Array.isArray(rows) ? rows.map(one) : one(rows);
}

// =============================================================================
// DATA PRIBADI PEGAWAI / NAKES (NIK, HP, alamat, email, NPWP, rekening, BPJS)
// =============================================================================
/**
 * Izin yang boleh melihat data pribadi staf secara utuh: pengelola SDM & pengelola master.
 * Pemilik `sdm.lihat` (kepala unit, manajemen), `gaji.proses`, dsb. melihat versi tersamar.
 */
export const IZIN_PII_PEGAWAI = ['sdm.kelola', 'master.kelola'];

export const bolehLihatPiiPegawai = (user, izin = IZIN_PII_PEGAWAI) => izin.some((k) => hasPermission(user?.izin, k));

const RULES_PEGAWAI = {
  nik: (v) => maskDigits(v),
  no_hp: (v) => maskDigits(String(v), 4, 2),
  telepon: (v) => maskDigits(String(v), 4, 2),
  email: (v) => maskEmail(v),
  alamat: (v) => maskAlamat(v),
  npwp: (v) => maskDigits(String(v), 2, 3),
  bank_rekening: (v) => `••••${String(v).slice(-4)}`,
  no_bpjs_kes: (v) => maskDigits(String(v), 3, 3),
  no_bpjs_tk: (v) => maskDigits(String(v), 3, 3),
  no_sim: (v) => maskDigits(String(v), 2, 2),
};

/** Samarkan field pribadi staf pada satu baris (objek baru; kolom kosong dibiarkan). */
export function maskPegawai(row) {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row };
  for (const [k, fn] of Object.entries(RULES_PEGAWAI)) if (out[k] != null && out[k] !== '') out[k] = fn(out[k]);
  return out;
}
