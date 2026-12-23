/**
 * PEMERIKSAAN OTOMATIS untuk butir self security assessment (kolom ssa_kontrol.cek_otomatis).
 * Setiap pemeriksa mengembalikan { status: 'MEMENUHI'|'SEBAGIAN'|'TIDAK_MEMENUHI', nilai, keterangan }.
 * Hasil hanya SARAN bukti — penilai tetap memutuskan status butir (dan dapat menambah bukti).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { query } from '../../db/pool.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { pengaturanPdp } from '../pelindungan-data/pdp.service.js';
import { pengaturanDowntime } from '../downtime/snapshot.js';
import { statusEnkripsiDb, nilaiEnkripsi } from '../../core/enkripsi-db.js';
import { statusDeteksi } from '../keamanan/anomali.js';

const M = 'MEMENUHI';
const S = 'SEBAGIAN';
const T = 'TIDAK_MEMENUHI';
const h = (status, nilai, keterangan) => ({ status, nilai, keterangan });

/** Evaluasi murni dari angka (diuji tanpa DB). */
export const evaluasi = {
  password_min: (n) => (n >= 12 ? h(M, n, `Panjang minimal ${n} karakter`) : n >= 8 ? h(S, n, `Panjang minimal ${n} (< 12 yang disyaratkan ASVS L2)`) : h(T, n, 'Panjang minimal < 8')),
  lockout: ({ maks, menit }) => (maks <= 10 && menit >= 5 ? h(M, { maks, menit }, `Kunci ${menit} menit setelah ${maks}× gagal + rate limit IP/pengguna`) : h(S, { maks, menit }, 'Ambang penguncian terlalu longgar')),
  logout_idle: (m) => (m > 0 && m <= 30 ? h(M, m, `Logout otomatis ${m} menit tidak aktif`) : m > 30 ? h(S, m, `Idle ${m} menit (> 30 menit)`) : h(T, m, 'Logout idle nonaktif')),
  admin_2fa: ({ wajib, tanpa }) =>
    wajib > 0 && wajib <= 80 && tanpa === 0 ? h(M, { wajib, tanpa }, `2FA wajib untuk level ≥ ${wajib}; semua admin sudah 2FA`) : tanpa === 0 ? h(S, { wajib, tanpa }, 'Semua admin sudah 2FA, tetapi kebijakan wajib 2FA belum aktif') : h(T, { wajib, tanpa }, `${tanpa} akun admin aktif belum memakai 2FA`),
  pks: ({ aktif, tanpaKlausul, kedaluwarsa }) =>
    aktif === 0 ? h(T, { aktif }, 'Belum ada prosesor pihak ketiga terdaftar') : tanpaKlausul === 0 && kedaluwarsa === 0 ? h(M, { aktif }, `${aktif} prosesor aktif, semua PKS memuat klausul PDP & berlaku`) : h(S, { aktif, tanpaKlausul, kedaluwarsa }, `${tanpaKlausul} PKS tanpa klausul PDP, ${kedaluwarsa} kedaluwarsa`),
  backup: (jam) => (jam === null ? h(T, null, 'Belum ada backup tercatat') : jam <= 26 ? h(M, jam, `Backup terakhir ${jam} jam lalu`) : jam <= 72 ? h(S, jam, `Backup terakhir ${jam} jam lalu (> 24 jam)`) : h(T, jam, `Backup terakhir ${jam} jam lalu`)),
  // SATUSEHAT Security Assessment
  hash_password: ({ polos, terbungkus, bcrypt, lain }) =>
    polos > 0
      ? h(T, { polos }, `${polos} akun masih menyimpan hash MD5 polos (warisan v1) — pekerja bungkus-md5 belum berjalan`)
      : h(M, { bcrypt, terbungkus, lain }, `bcrypt cost 12: ${bcrypt} akun; MD5 warisan dibungkus bcrypt: ${terbungkus} akun (di-upgrade saat login); nonaktif/kosong: ${lain}`),
  admin_ip: ({ jumlah, level }) =>
    jumlah > 0 ? h(M, { jumlah, level }, `${jumlah} alamat/CIDR diizinkan untuk akun level ≥ ${level}`) : h(S, { jumlah }, 'Fitur tersedia tetapi daftar IP akun admin belum diisi (Konsol Super Admin → Keamanan)'),
  anomali_akses: (st) =>
    !st.aktif
      ? h(T, st, 'Deteksi anomali akses dinonaktifkan')
      : st.belum_ditinjau_lebih_7_hari > 0
        ? h(S, st, `${st.belum_ditinjau_lebih_7_hari} temuan anomali belum ditinjau lebih dari 7 hari`)
        : h(M, st, `Deteksi aktif (ambang ${st.ambang.pasien_per_jam} pasien/jam, cetak ${st.ambang.cetak_per_jam}/jam, BTG ${st.ambang.btg_per_hari}/hari); ${st.temuan_30_hari} temuan 30 hari, ${st.belum_ditinjau} belum ditinjau`),
  snapshot: ({ aktif, menit, interval }) =>
    !aktif ? h(T, { aktif }, 'Snapshot downtime berkala belum diaktifkan') : menit !== null && menit <= interval * 2 ? h(M, { menit }, `Snapshot terakhir ${menit} menit lalu`) : h(S, { menit }, 'Snapshot aktif tetapi tidak mutakhir'),
};

async function jamBackup() {
  try {
    const st = JSON.parse(await fs.readFile(path.join(path.resolve(process.env.BACKUP_DIR || 'backups'), 'status.json'), 'utf8'));
    const t = new Date(st.terakhir).getTime();
    return Number.isNaN(t) ? null : Math.round((Date.now() - t) / 3_600_000);
  } catch {
    return null;
  }
}

/** Jalankan semua pemeriksaan. @returns {Promise<Record<string, {status,nilai,keterangan}>>} */
export async function jalankanCekOtomatis() {
  const [keamanan, pdp, downtime] = await Promise.all([getSetting('keamanan'), pengaturanPdp(), pengaturanDowntime()]);
  const [[adm], [belumRantai], [ropa], [prs], [snap], [pt]] = await Promise.all([
    query(
      `SELECT COUNT(*) AS n FROM pengguna u JOIN peran r ON r.id = u.peran_id LEFT JOIN pengguna_2fa f ON f.pengguna_id = u.id AND f.aktif = 1
        WHERE u.deleted_at IS NULL AND u.aktif = 1 AND r.level >= 80 AND f.pengguna_id IS NULL`,
    ),
    query('SELECT COUNT(*) AS n FROM audit_log WHERE seq IS NULL AND created_at < NOW() - INTERVAL 5 MINUTE'),
    query("SELECT SUM(status = 'AKTIF') AS aktif, SUM(status = 'DRAF') AS draf FROM pdp_ropa WHERE deleted_at IS NULL"),
    query(
      `SELECT COUNT(*) AS aktif, SUM(klausul_pdp = 0) AS tanpa, SUM(berlaku_sampai IS NOT NULL AND berlaku_sampai < CURDATE()) AS kedaluwarsa
         FROM pdp_prosesor WHERE deleted_at IS NULL AND status = 'AKTIF'`,
    ),
    query('SELECT TIMESTAMPDIFF(MINUTE, MAX(created_at), NOW()) AS menit FROM downtime_snapshot'),
    query(
      `SELECT (SELECT COUNT(*) FROM keamanan_pentest WHERE status IN ('LAPORAN_DITERIMA','SELESAI') AND independen = 1
                AND COALESCE(laporan_diterima_at, jadwal_selesai, jadwal_mulai) >= CURDATE() - INTERVAL 12 MONTH) AS pentest,
              (SELECT COUNT(*) FROM keamanan_temuan WHERE tingkat IN ('KRITIS','TINGGI') AND status IN ('TERBUKA','DALAM_PERBAIKAN') AND target_selesai < CURDATE()) AS lewat`,
    ),
  ]);
  const [hash, enk, anm] = await Promise.all([
    query(
      `SELECT SUM(password_hash LIKE 'md5:%') AS polos, SUM(password_hash LIKE 'bmd5:%') AS terbungkus,
              SUM(password_hash REGEXP '^[$]2[aby][$]') AS bcrypt, COUNT(*) AS total FROM pengguna WHERE deleted_at IS NULL`,
    ).then(([r]) => r),
    statusEnkripsiDb().catch(() => null),
    statusDeteksi().catch(() => null),
  ]);
  const nAdm = Number(adm.n);
  const ropaAktif = Number(ropa.aktif ?? 0);
  const ropaDraf = Number(ropa.draf ?? 0);
  return {
    password_min: evaluasi.password_min(Number(keamanan?.password_min ?? 8)),
    lockout: evaluasi.lockout({ maks: Number(keamanan?.maks_gagal_login ?? 5), menit: Number(keamanan?.kunci_menit ?? 15) }),
    logout_idle: evaluasi.logout_idle(Number(keamanan?.logout_idle_menit ?? 30)),
    cookie_secure: env.COOKIE_SECURE ? h(M, true, 'COOKIE_SECURE=true') : h(env.isProduction ? T : S, false, env.isProduction ? 'COOKIE_SECURE=false di produksi' : 'COOKIE_SECURE=false (lingkungan non-produksi)'),
    admin_2fa: evaluasi.admin_2fa({ wajib: Number(keamanan?.wajib_2fa_level ?? 0), tanpa: nAdm }),
    audit_integritas: Number(belumRantai.n) === 0 ? h(M, 0, 'Semua baris audit tersambung ke rantai hash (verifikasi penuh: Keamanan → Integritas)') : h(S, Number(belumRantai.n), `${belumRantai.n} baris audit belum tersambung`),
    ropa_aktif: ropaAktif > 0 && ropaDraf === 0 ? h(M, ropaAktif, `${ropaAktif} kegiatan pemrosesan aktif`) : ropaAktif > 0 ? h(S, { ropaAktif, ropaDraf }, `${ropaDraf} ROPA masih draf`) : h(T, 0, 'Belum ada ROPA aktif'),
    node_env: env.isProduction ? h(M, env.NODE_ENV, 'NODE_ENV=production') : h(T, env.NODE_ENV, `NODE_ENV=${env.NODE_ENV}`),
    pentest_12_bulan:
      Number(pt.pentest) > 0 && Number(pt.lewat) === 0 ? h(M, Number(pt.pentest), 'Pentest independen ≤ 12 bulan, tidak ada temuan kritis/tinggi lewat tenggat') : Number(pt.pentest) > 0 ? h(S, Number(pt.lewat), `${pt.lewat} temuan kritis/tinggi lewat tenggat`) : h(T, 0, 'Belum ada pentest independen dalam 12 bulan'),
    pks_pdp: evaluasi.pks({ aktif: Number(prs.aktif ?? 0), tanpaKlausul: Number(prs.tanpa ?? 0), kedaluwarsa: Number(prs.kedaluwarsa ?? 0) }),
    dpo_terisi: pdp?.dpo_nama && (pdp.dpo_email || pdp.dpo_telepon) ? h(M, pdp.dpo_nama, `DPO: ${pdp.dpo_nama}`) : h(T, null, 'Kontak DPO belum diisi (Pelindungan Data → Pengaturan)'),
    backup_terbaru: evaluasi.backup(await jamBackup()),
    hash_password: evaluasi.hash_password({
      polos: Number(hash.polos ?? 0),
      terbungkus: Number(hash.terbungkus ?? 0),
      bcrypt: Number(hash.bcrypt ?? 0),
      lain: Number(hash.total ?? 0) - Number(hash.polos ?? 0) - Number(hash.terbungkus ?? 0) - Number(hash.bcrypt ?? 0),
    }),
    admin_ip: evaluasi.admin_ip({ jumlah: (keamanan?.admin_ip_izin ?? []).length, level: Number(keamanan?.admin_ip_level ?? 80) }),
    enkripsi_db: enk ? (({ status, keterangan }) => h(status, { tabel: `${enk.tabel.terenkripsi}/${enk.tabel.total}`, keyring: enk.keyring.aktif }, keterangan))(nilaiEnkripsi(enk)) : h(T, null, 'Status enkripsi basis data tidak dapat dibaca'),
    anomali_akses: anm ? evaluasi.anomali_akses(anm) : h(T, null, 'Tabel keamanan_anomali belum ada (jalankan migrasi 832)'),
    snapshot_downtime: evaluasi.snapshot({ aktif: Boolean(downtime?.snapshot_aktif), menit: snap.menit === null ? null : Number(snap.menit), interval: Number(downtime?.interval_menit ?? 60) }),
  };
}

/** Skor kepatuhan: MEMENUHI 1, SEBAGIAN 0,5; TIDAK_BERLAKU dikeluarkan. @returns {number|null} persen */
export function hitungSkor(statuses) {
  const berlaku = statuses.filter((s) => s !== 'TIDAK_BERLAKU');
  if (!berlaku.length) return null;
  const nilai = berlaku.reduce((n, s) => n + (s === 'MEMENUHI' ? 1 : s === 'SEBAGIAN' ? 0.5 : 0), 0);
  return Math.round((nilai / berlaku.length) * 10000) / 100;
}

/** Tenggat remediasi bawaan per tingkat (hari) — kebijakan umum manajemen kerentanan. */
export const TENGGAT_HARI = { KRITIS: 7, TINGGI: 30, SEDANG: 90, RENDAH: 180, INFO: null };

