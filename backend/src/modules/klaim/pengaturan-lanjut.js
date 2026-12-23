/**
 * PENGATURAN KLAIM JKN LANJUTAN (kunci `pengaturan.klaim_lanjut`) — ANALISIS-GAP-2026-NOV.
 *
 * Disimpan terpisah dari `pengaturan.klaim` (batas kirim hari kerja) agar PUT /klaim/pengaturan lama
 * tidak menimpa nilai di sini. Semua angka di bawah adalah ATURAN YANG DAPAT DIKONFIGURASI:
 *
 *  - kedaluwarsa_bulan / peringatan_kedaluwarsa_hari (N1-01): Perpres 82/2018 — klaim kedaluwarsa bila
 *    tidak diajukan dalam 6 bulan sejak pelayanan selesai; peringatan H-30.
 *  - sitb_wajib (N1-06): blokir finalisasi klaim diagnosis TB (A15–A19) tanpa validasi SITB
 *    (E-Klaim sendiri menolak claim_final dengan E2066).
 *  - payor (N1-08): daftar jaminan E-Klaim (payor_id = Payplan ID & payor_cd = Code dari menu E-Klaim
 *    "Setup → Jaminan" di RS). `nomor_klaim: true` → nomor_sep diambil dari generate_claim_number.
 *    Hanya payor_id 3 (JKN) dan 73 (Jaminan Bayi Baru Lahir) yang disebut di manual 5.10; payor_cd
 *    payor 73 SENGAJA dikosongkan — wajib diisi dari aplikasi E-Klaim RS sebelum dipakai.
 *    JAMPERSAL (Jaminan Persalinan) disediakan sebagai payor yang DAPAT DIKONFIGURASI: payor_id & payor_cd
 *    kosong (payor_id kosong = belum dikonfigurasi; klaim ditolak sampai diisi). Juknis/DAK Jampersal
 *    yang berlaku (status 2025/2026 belum diverifikasi) wajib dikonfirmasi RS sebelum dipakai.
 *  - sla (N2-01): tenggat tanggapan pending/dispute — BUKAN angka regulasi; sesuaikan dengan PKS &
 *    juknis verifikasi klaim yang berlaku di RS.
 *  - denda (N2-02): Perpres 82/2018 — pembayaran paling lambat 15 hari sejak dokumen klaim lengkap,
 *    ganti rugi 1% per bulan keterlambatan. Jenis hari & cara hitung bulan dapat diatur.
 *  - fraud (N2-07): ambang analitik pola kecurangan (bukan regulasi; disepakati Tim PK RS).
 */
import { query, queryOne } from '../../db/pool.js';

export const DEFAULT_LANJUT = Object.freeze({
  kedaluwarsa_bulan: 6,
  peringatan_kedaluwarsa_hari: 30,
  sitb_wajib: true,
  payor: [
    { kode: 'JKN', label: 'JKN (BPJS Kesehatan)', payor_id: '3', payor_cd: 'JKN', nomor_klaim: false, bayi: false },
    { kode: 'BAYI_BARU_LAHIR', label: 'Jaminan Bayi Baru Lahir', payor_id: '73', payor_cd: '', nomor_klaim: true, bayi: true },
    // Jampersal: payor_id & payor_cd SENGAJA kosong — status program & juknis Jampersal (DAK nonfisik)
    // 2025/2026 belum diverifikasi. Konfirmasi juknis yang berlaku & salin Payplan ID/Code dari E-Klaim RS.
    { kode: 'JAMPERSAL', label: 'Jampersal (Jaminan Persalinan)', payor_id: '', payor_cd: '', nomor_klaim: true, bayi: false },
  ],
  sla: { pending_hari: 7, dispute_hari: 14, jenis_hari: 'KALENDER' },
  denda: { jatuh_tempo_hari: 15, jenis_hari: 'KERJA', persen_per_bulan: 1, metode: 'PRORATA' },
  fraud: { min_klaim: 10, ambang_z: 2, readmisi_hari: 30, fragmentasi_hari: 7, cppt_min_karakter: 40 },
});

/** Gabungkan nilai tersimpan dengan bawaan (objek bertingkat digabung per kunci, daftar payor diganti utuh). */
export function gabungPengaturan(simpan = {}) {
  const d = DEFAULT_LANJUT;
  const v = simpan ?? {};
  return {
    kedaluwarsa_bulan: v.kedaluwarsa_bulan ?? d.kedaluwarsa_bulan,
    peringatan_kedaluwarsa_hari: v.peringatan_kedaluwarsa_hari ?? d.peringatan_kedaluwarsa_hari,
    sitb_wajib: v.sitb_wajib ?? d.sitb_wajib,
    payor: Array.isArray(v.payor) && v.payor.length ? v.payor : d.payor.map((p) => ({ ...p })),
    sla: { ...d.sla, ...(v.sla ?? {}) },
    denda: { ...d.denda, ...(v.denda ?? {}) },
    fraud: { ...d.fraud, ...(v.fraud ?? {}) },
  };
}

export async function getPengaturanLanjut(conn) {
  const row = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'klaim_lanjut'", [], conn);
  const nilai = typeof row?.nilai === 'string' ? JSON.parse(row.nilai) : row?.nilai;
  return gabungPengaturan(nilai);
}

export async function setPengaturanLanjut(nilai, userId) {
  await query(
    "INSERT INTO pengaturan (kunci, nilai, is_publik, updated_by) VALUES ('klaim_lanjut', ?, 0, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)",
    [JSON.stringify(nilai), userId],
  );
  return gabungPengaturan(nilai);
}

/** Payor E-Klaim untuk sebuah klaim (NULL/JKN = payor JKN bawaan). */
export function payorKlaim(pg, payorKode) {
  const kode = payorKode || 'JKN';
  return pg.payor.find((p) => p.kode === kode) ?? (kode === 'JKN' ? DEFAULT_LANJUT.payor[0] : null);
}

/** Tambah n hari (kalender) ke tanggal YYYY-MM-DD. */
export function tambahHari(tgl, n) {
  const d = new Date(`${String(tgl).slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Tambah n bulan kalender (tanggal 31 → hari terakhir bulan tujuan). */
export function tambahBulan(tgl, n) {
  const [y, m, dd] = String(tgl).slice(0, 10).split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const akhir = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(dd, akhir));
  return target.toISOString().slice(0, 10);
}

/** Selisih hari kalender b − a (YYYY-MM-DD). */
export function selisihHari(a, b) {
  return Math.round((Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

/**
 * Tanggal setelah n HARI KERJA dari `tgl` (Senin–Jumat, kecuali tanggal di `libur`).
 * @param {string} tgl YYYY-MM-DD
 * @param {number} n
 * @param {Set<string>} [libur]
 */
export function tambahHariKerja(tgl, n, libur = new Set()) {
  let d = String(tgl).slice(0, 10);
  let sisa = n;
  while (sisa > 0) {
    d = tambahHari(d, 1);
    const w = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (w !== 0 && w !== 6 && !libur.has(d)) sisa--;
  }
  return d;
}

/** Hari libur nasional (modul SDM) dalam rentang — untuk jatuh tempo berbasis hari kerja. */
export async function hariLibur(dari, sampai) {
  try {
    const rows = await query("SELECT DATE_FORMAT(tanggal, '%Y-%m-%d') AS t FROM sdm_hari_libur WHERE jenis = 'NASIONAL' AND tanggal BETWEEN ? AND ?", [dari, sampai]);
    return new Set(rows.map((r) => r.t));
  } catch {
    return new Set(); // tabel SDM belum ada → hanya Sabtu/Minggu
  }
}
