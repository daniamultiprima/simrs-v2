/**
 * STATUS ENKRIPSI DATA SAAT DISIMPAN (encryption at rest) — MySQL 8.0/8.4 InnoDB
 * (SATUSEHAT Security Assessment: "Data sensitif wajib dienkripsi saat disimpan").
 *
 * Mekanisme: InnoDB data-at-rest encryption + komponen keyring (mis. component_keyring_file
 * di MySQL Community). Diverifikasi pada MySQL 8.4.3: tabel ENCRYPTION='Y' tidak lagi memuat
 * teks asli di berkas .ibd; tanpa keyring, ALTER ... ENCRYPTION='Y' gagal (ER 3185).
 * Langkah pemasangan: docs/keamanan-satusehat/ENKRIPSI-AT-REST.md; penerapan: scripts/enkripsi-db.js.
 *
 * MariaDB memakai mekanisme berbeda (plugin file_key_management) — tidak diperiksa di sini.
 */
import { query } from '../db/pool.js';

/**
 * @returns {Promise<{
 *   server: string, mariadb: boolean, keyring: { aktif: boolean, komponen: string|null },
 *   skema: { nama: string, default_enkripsi: boolean|null },
 *   tabel: { total: number, terenkripsi: number, belum: string[] },
 *   log: { redo: boolean|null, undo: boolean|null, binlog: boolean|null, binlog_aktif: boolean|null },
 * }>}
 */
export async function statusEnkripsiDb() {
  const [v] = await query('SELECT VERSION() AS v, DATABASE() AS db');
  const server = String(v.v);
  const mariadb = /mariadb/i.test(server);
  const hasil = {
    server,
    mariadb,
    // aktif: true/false bila terbaca; null bila akun tidak berhak membaca status keyring.
    keyring: { aktif: null, komponen: null, disimpulkan: false },
    skema: { nama: v.db, default_enkripsi: null },
    tabel: { total: 0, terenkripsi: 0, belum: [] },
    log: { redo: null, undo: null, binlog: null, binlog_aktif: null },
  };
  if (mariadb) return hasil;

  try {
    const rows = await query("SELECT STATUS_KEY, STATUS_VALUE FROM performance_schema.keyring_component_status WHERE STATUS_KEY IN ('Component_name','Component_status')");
    const m = Object.fromEntries(rows.map((r) => [r.STATUS_KEY, r.STATUS_VALUE]));
    if (rows.length) hasil.keyring = { aktif: m.Component_status === 'Active', komponen: m.Component_name ?? null, disimpulkan: false };
  } catch {
    // Akun aplikasi umumnya tidak berhak membaca performance_schema.keyring_component_status
    // (perlu GRANT SELECT khusus) — status dibiarkan null (tidak diketahui), BUKAN dianggap mati.
  }
  try {
    const [s] = await query('SELECT DEFAULT_ENCRYPTION AS d FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()');
    hasil.skema.default_enkripsi = s ? String(s.d).toUpperCase() === 'YES' : null;
  } catch {
    /* kolom DEFAULT_ENCRYPTION ada sejak MySQL 8.0.16 */
  }
  const tabel = await query(
    `SELECT TABLE_NAME AS t, CREATE_OPTIONS AS o FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND ENGINE = 'InnoDB' AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME`,
  );
  hasil.tabel.total = tabel.length;
  for (const r of tabel) {
    if (/ENCRYPTION='Y'/i.test(String(r.o ?? ''))) hasil.tabel.terenkripsi += 1;
    else hasil.tabel.belum.push(r.t);
  }
  try {
    const [g] = await query('SELECT @@innodb_redo_log_encrypt AS enk_redo, @@innodb_undo_log_encrypt AS enk_undo, @@binlog_encryption AS enk_binlog, @@log_bin AS binlog_aktif');
    hasil.log = { redo: Boolean(Number(g.enk_redo)), undo: Boolean(Number(g.enk_undo)), binlog: Boolean(Number(g.enk_binlog)), binlog_aktif: Boolean(Number(g.binlog_aktif)) };
  } catch {
    /* variabel tidak tersedia */
  }
  // Status keyring tidak terbaca: simpulkan dari bukti yang pasti. InnoDB menolak tabel ENCRYPTION='Y'
  // maupun enkripsi redo/undo log tanpa keyring aktif, jadi keberadaannya membuktikan keyring aktif.
  if (hasil.keyring.aktif === null && (hasil.tabel.terenkripsi > 0 || hasil.log.redo || hasil.log.undo)) {
    hasil.keyring = { aktif: true, komponen: null, disimpulkan: true };
  }
  return hasil;
}

/**
 * Nilai kepatuhan (fungsi murni) untuk asesmen keamanan.
 * MEMENUHI: keyring aktif, semua tabel terenkripsi, default skema terenkripsi, redo & undo terenkripsi
 *           (binlog terenkripsi bila binlog aktif).
 * SEBAGIAN: keyring aktif dan sebagian tabel terenkripsi / log belum.
 * TIDAK_MEMENUHI: keyring tidak aktif atau tidak ada tabel terenkripsi.
 */
export function nilaiEnkripsi(st) {
  if (st.mariadb) return { status: 'SEBAGIAN', keterangan: `Server ${st.server}: periksa enkripsi MariaDB (file_key_management) secara manual` };
  const { total, terenkripsi } = st.tabel;
  if (st.keyring.aktif === false) return { status: 'TIDAK_MEMENUHI', keterangan: 'Keyring InnoDB tidak aktif — tabel tidak dapat dienkripsi (lihat docs/keamanan-satusehat/ENKRIPSI-AT-REST.md)' };
  if (st.keyring.aktif !== true) {
    return { status: 'TIDAK_MEMENUHI', keterangan: 'Status keyring tidak dapat dibaca akun aplikasi (perlu GRANT SELECT ON performance_schema.keyring_component_status) dan belum ada tabel/log terenkripsi' };
  }
  if (!terenkripsi) return { status: 'TIDAK_MEMENUHI', keterangan: `Keyring aktif, tetapi 0 dari ${total} tabel terenkripsi — jalankan node scripts/enkripsi-db.js --terapkan` };
  const logOk = st.log.redo && st.log.undo && (!st.log.binlog_aktif || st.log.binlog);
  if (terenkripsi === total && st.skema.default_enkripsi && logOk) {
    return { status: 'MEMENUHI', keterangan: `${terenkripsi}/${total} tabel terenkripsi; default skema, redo & undo log${st.log.binlog_aktif ? ', binlog' : ''} terenkripsi (${st.keyring.komponen ?? 'keyring aktif — disimpulkan dari tabel/log terenkripsi'})` };
  }
  const kurang = [];
  if (terenkripsi < total) kurang.push(`${total - terenkripsi} tabel belum terenkripsi`);
  if (!st.skema.default_enkripsi) kurang.push('default enkripsi skema belum aktif');
  if (!st.log.redo) kurang.push('redo log');
  if (!st.log.undo) kurang.push('undo log');
  if (st.log.binlog_aktif && !st.log.binlog) kurang.push('binlog');
  return { status: 'SEBAGIAN', keterangan: `${terenkripsi}/${total} tabel terenkripsi; belum: ${kurang.join(', ')}` };
}
