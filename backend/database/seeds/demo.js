/**
 * DATA DEMO — gambaran rumah sakit yang sedang beroperasi (khusus demo / pelatihan).
 *
 *   npm run db:demo                       → jumlah bawaan (2 pasien, 15 obat, 8 BMHP, 10 barang umum, 3 pemasok)
 *   npm run db:demo -- --pasien=4 --obat=20
 *   npm run db:demo -- --paksa            → tetap jalan walau database sudah berisi pasien/transaksi NON-demo
 *
 * Opsi: --pasien=N --obat=N --bmhp=N --barang-umum=N --pemasok=N --paksa --hapus --bantuan
 * Env : DEMO_PASSWORD (password SEMUA akun demo, bawaan "Demo12345!"),
 *       API_URL (opsional: pakai backend yang sedang berjalan; tanpa ini backend dijalankan
 *       di dalam proses seeder sehingga riwayat bisa diberi tanggal mundur).
 *
 * Prasyarat: npm run db:migrate && npm run db:seed (database yang sama, lihat .env / DB_*).
 *
 * CARA KERJA
 *  - Master data & transaksi dibuat lewat API aplikasi (validasi, penomoran, event, tagihan,
 *    jurnal otomatis & jejak audit persis seperti dari layar). SQL langsung hanya untuk
 *    membaca, membuat akun bootstrap "demo.admin", tabel penanda & kode ICD tambahan.
 *  - Idempoten: setiap langkah dicatat di tabel `_demo_data`; menjalankan ulang hanya
 *    melanjutkan langkah yang belum selesai (tidak menggandakan data).
 *  - AMAN: ditolak bila NODE_ENV=production, atau bila database sudah berisi pasien
 *    non-demo (kecuali --paksa).
 */
import bcrypt from 'bcryptjs';
import http from 'node:http';
import '../../src/config/load-env.js';
import { bacaOpsi, bukaDb, siapkanPenanda, buatLangkah, KlienApi, pasangJamDemo, setJam, jam, log, tabel, hariIniNyata, DEFAULT_JUMLAH } from './demo/lib.js';
import { PENANDA, STATUS_BED } from './demo/data.js';
import { seedMaster } from './demo/master.js';
import { seedAkunDanSdm, daftarAkun } from './demo/sdm.js';
import { seedKlinis } from './demo/klinis.js';
import { seedPemasok, seedStokFarmasi, seedLogistik, seedKeuangan, seedMutuDanLainnya } from './demo/lainnya.js';
// ---- [pengkajian-rm] Pengkajian rekam medis (migrasi 662) ----
import { seedPengkajianRm } from './demo/pengkajian-rm.js';
// ---- [jasa-pelayanan] Jasa pelayanan berbasis aturan (migrasi 663) ----
import { seedJasaPelayanan } from './demo/jasa-pelayanan.js';
// ---- [fhir-api] Klien API FHIR R4 internal baca-saja (migrasi 615) ----
import { seedFhirApi } from './demo/fhir-api.js';

const BANTUAN = `
Pemakaian: npm run db:demo -- [opsi]

  --pasien=N        jumlah pasien demo (bawaan ${DEFAULT_JUMLAH.pasien}; 2 pertama berskenario lengkap)
  --obat=N          jumlah obat (bawaan ${DEFAULT_JUMLAH.obat}, maks 20)
  --bmhp=N          jumlah BMHP/alkes (bawaan ${DEFAULT_JUMLAH.bmhp}, maks 10)
  --barang-umum=N   jumlah barang umum logistik (bawaan ${DEFAULT_JUMLAH.barang}, maks 12)
  --pemasok=N       jumlah pemasok (bawaan ${DEFAULT_JUMLAH.pemasok}, maks 3)
  --paksa           jalankan walau database sudah berisi pasien/transaksi non-demo
  --hapus           petunjuk menghapus data demo
  --bantuan         tampilkan bantuan ini

Env: DEMO_PASSWORD (bawaan Demo12345!), API_URL (opsional), DB_HOST/DB_PORT/DB_NAME/...`;

const PASSWORD_BAWAAN = 'Demo12345!';
let server = null;

async function main() {
  const opsi = bacaOpsi();
  if (opsi.bantuan) return console.log(BANTUAN);

  if ((process.env.NODE_ENV ?? 'development') === 'production') {
    console.error('❌ Ditolak: NODE_ENV=production. Data demo hanya untuk database pengembangan/pelatihan.');
    process.exitCode = 1;
    return;
  }
  if (opsi.hapus) {
    console.log(`
Menghapus data demo
───────────────────
Data demo saling terkait dengan transaksi turunan (jurnal, stok, audit, nomor urut),
sehingga penghapusan sebagian tidak aman. Cara yang disarankan:

  1. Database khusus demo  →  npm run db:reset   (hapus total, migrasi & seed ulang)
  2. Atau pakai database terpisah, mis. DB_NAME=simrs_demo, lalu hapus database itu.

Daftar data yang dibuat seeder ada di tabel _demo_data (kunci, entitas, entitas_id).`);
    return;
  }

  const password = process.env.DEMO_PASSWORD || PASSWORD_BAWAAN;
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new Error('DEMO_PASSWORD minimal 8 karakter, mengandung huruf dan angka');

  const db = await bukaDb();
  console.log(`🧪 Data demo SIMRS → database "${db.nama}"`);

  // ---- Prasyarat ------------------------------------------------------------
  const adaTabel = await db.nilai("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('pasien','peran','unit')");
  if (Number(adaTabel) < 3) throw new Error('Tabel belum ada. Jalankan dulu: npm run db:migrate && npm run db:seed');
  if (!(await db.idDari('peran', 'kode', 'SUPERADMIN')) || !(await db.idDari('unit', 'kode', 'PINT'))) throw new Error('Data awal belum ada. Jalankan dulu: npm run db:seed');
  await siapkanPenanda(db);

  // ---- Pengaman: jangan campur dengan data pasien sungguhan --------------------
  const nonDemo = await db.nilai(
    `SELECT COUNT(*) FROM pasien p
      WHERE p.id NOT IN (SELECT entitas_id FROM _demo_data WHERE entitas = 'pasien' AND entitas_id IS NOT NULL)
        AND COALESCE(p.catatan, '') NOT LIKE ?`,
    [`%${PENANDA}%`],
  );
  const transaksiNonDemo = await db.nilai(
    `SELECT COUNT(*) FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id
      WHERE p.id NOT IN (SELECT entitas_id FROM _demo_data WHERE entitas = 'pasien' AND entitas_id IS NOT NULL)
        AND COALESCE(p.catatan, '') NOT LIKE ?`,
    [`%${PENANDA}%`],
  );
  if ((Number(nonDemo) > 0 || Number(transaksiNonDemo) > 0) && !opsi.paksa) {
    console.error(`\n❌ Ditolak: database berisi ${nonDemo} pasien & ${transaksiNonDemo} kunjungan yang BUKAN data demo.
   Data demo sebaiknya dimuat di database kosong/pelatihan (npm run db:reset).
   Bila yakin, ulangi dengan: npm run db:demo -- --paksa`);
    process.exitCode = 1;
    await db.conn.end();
    return;
  }
  if (Number(nonDemo) > 0) log.peringatan(`--paksa: ${nonDemo} pasien non-demo ada di database ini.`);

  // ---- Akun bootstrap demo.admin (Super Admin) ---------------------------------
  const hash = await bcrypt.hash(password, 12);
  const adminId = await db.idDari('pengguna', 'username', 'demo.admin');
  if (adminId) {
    const tercatat = await db.satu("SELECT 1 FROM _demo_data WHERE kunci = 'pengguna:demo.admin'");
    if (!tercatat) throw new Error('Akun "demo.admin" sudah ada tetapi bukan buatan seeder demo — hapus/ganti nama akun tersebut dahulu.');
    await db.q('UPDATE pengguna SET password_hash = ?, aktif = 1, gagal_login = 0, terkunci_sampai = NULL, deleted_at = NULL, token_versi = token_versi + 1 WHERE id = ?', [hash, adminId]);
  } else {
    const r = await db.q('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', ['demo.admin', 'Admin Demo', hash, await db.idDari('peran', 'kode', 'SUPERADMIN')]);
    await db.q("INSERT INTO _demo_data (kunci, entitas, entitas_id) VALUES ('pengguna:demo.admin', 'pengguna', ?)", [r.insertId]);
  }

  // ---- Kebijakan 2FA untuk database demo/pelatihan ------------------------------
  // Seed instalasi baru mewajibkan 2FA bagi level ≥ 80. Database demo dipakai untuk pelatihan & presentasi
  // dengan akun bersama, sehingga kewajiban 2FA dimatikan (fitur 2FA tetap dapat dicoba per akun).
  // Catatan: backend eksternal (API_URL) menyimpan cache pengaturan ±60 detik.
  await db.q(
    `INSERT INTO pengaturan (kunci, nilai) VALUES ('keamanan', JSON_OBJECT('wajib_2fa_level', 0))
     ON DUPLICATE KEY UPDATE nilai = JSON_SET(nilai, '$.wajib_2fa_level', 0)`,
  );

  // ---- Backend: eksternal (API_URL) atau di dalam proses (dengan jam demo) ----
  let baseUrl = process.env.API_URL;
  if (baseUrl) {
    log.info(`Memakai backend yang berjalan di ${baseUrl} (riwayat tercatat pada waktu sekarang)`);
  } else {
    baseUrl = await jalankanBackendInternal(db);
  }

  const api = new KlienApi(baseUrl, password);
  const admin = api.sebagai('demo.admin');
  api.resetPassword = async (username) => {
    const tercatat = await db.satu('SELECT entitas_id FROM _demo_data WHERE kunci = ?', [`pengguna:${username}`]);
    if (tercatat && username !== 'demo.admin') await admin.post(`/pengguna/${tercatat.entitas_id}/reset-password`, { password });
  };
  const langkah = buatLangkah(db);

  // ---- Data wilayah (alamat & NIK) ---------------------------------------------
  if (Number(await db.nilai('SELECT COUNT(*) FROM wilayah WHERE level = 4')) === 0) {
    log.info('Data wilayah kosong → memuat snapshot bawaan (±1 menit)...');
    try {
      await admin.post('/wilayah/snapshot');
    } catch (e) {
      if (e.status !== 409) throw e;
    }
    for (let i = 0; i < 120 && Number(await db.nilai('SELECT COUNT(*) FROM wilayah WHERE level = 4')) === 0; i++) await new Promise((r) => setTimeout(r, 2000));
  }

  // ---- Konteks bersama ----------------------------------------------------------
  const cache = new Map();
  const cari = (tabel, kolom = 'kode') => async (nilai) => {
    const k = `${tabel}:${nilai}`;
    if (!cache.has(k)) {
      const id = await db.idDari(tabel, kolom, nilai);
      if (!id) throw new Error(`${tabel} "${nilai}" tidak ditemukan`);
      cache.set(k, id);
    }
    return cache.get(k);
  };
  const ctx = {
    db, api, admin, langkah, opsi,
    unitId: cari('unit'), kelasId: cari('kelas'), nakesId: cari('nakes'), layananId: cari('layanan'), barangId: cari('barang'), penjaminId: cari('penjamin'),
  };

  await seedMaster(ctx);
  await seedAkunDanSdm(ctx);
  await seedPemasok(ctx);
  await seedKeuangan(ctx);
  await seedStokFarmasi(ctx);
  await seedKlinis(ctx);
  await statusBed(ctx);
  await seedLogistik(ctx);
  await seedMutuDanLainnya(ctx);
  // ---- [pengkajian-rm] putaran pengkajian RM + sebagian sampel dikaji ----
  await seedPengkajianRm(ctx);
  // ---- [jasa-pelayanan] aturan, indeks, periode gaji berjalan → distribusi ditetapkan ----
  await setJam(null);
  await seedJasaPelayanan(ctx);
  await setJam(null);
  // ---- [fhir-api] satu klien M2M berscope minimal (secret dicetak sekali) ----
  await seedFhirApi(ctx);

  await ringkasan(ctx, password);
  await db.conn.end();
}

/** Jalankan aplikasi Express di proses ini (port acak) dengan jam demo. */
async function jalankanBackendInternal(db) {
  pasangJamDemo();
  const { pool } = await import('../../src/db/pool.js');
  // Setiap kali koneksi dipinjam dari pool, samakan "jam" MySQL (NOW(), CURRENT_TIMESTAMP)
  // dengan jam demo. SET TIMESTAMP hanya berlaku untuk sesi koneksi itu.
  pool.pool.on('acquire', (conn) => {
    const sql = jam.offset ? `SET TIMESTAMP = ${(Date.now() / 1000).toFixed(3)}` : 'SET TIMESTAMP = DEFAULT';
    conn.query(sql, () => {});
  });
  const { createApp } = await import('../../src/app.js');
  const { syncMenus } = await import('../../src/modules/sistem/menu.service.js');
  await syncMenus().catch((e) => log.peringatan(`Sinkron menu: ${e.message}`));
  // Bagan akun standar dimuat otomatis oleh modul akuntansi saat start — tunggu sebentar.
  for (let i = 0; i < 60 && Number(await db.nilai('SELECT COUNT(*) FROM akun')) === 0; i++) await new Promise((r) => setTimeout(r, 500));
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  log.info(`Backend internal berjalan di ${url} (jam demo aktif)`);
  return url;
}

async function statusBed(ctx) {
  const { db, api, langkah } = ctx;
  log.judul('Status tempat tidur');
  const ns = api.sebagai('ns.dewi');
  for (const b of STATUS_BED) {
    await langkah(`bed-status:${b.kamar}:${b.bed}`, 'tempat_tidur', async () => {
      const bed = await db.satu('SELECT tt.id, tt.status FROM tempat_tidur tt JOIN kamar k ON k.id = tt.kamar_id WHERE k.kode = ? AND tt.kode = ?', [b.kamar, b.bed]);
      if (!bed || bed.status !== 'KOSONG') return bed?.id ?? null;
      await ns.patch(`/rawat-inap/bed/${bed.id}/status`, { status: b.status });
      return bed.id;
    });
  }
  const r = await db.q("SELECT tt.status, COUNT(*) n FROM tempat_tidur tt JOIN kamar k ON k.id = tt.kamar_id WHERE tt.aktif = 1 AND k.deleted_at IS NULL GROUP BY tt.status ORDER BY tt.status");
  log.ok(r.map((x) => `${x.status} ${x.n}`).join(', '));
}

async function ringkasan(ctx, password) {
  const { db } = ctx;
  const n = async (sql, p) => Number(await db.nilai(sql, p).catch(() => 0)) || 0;
  const baris = [
    ['Master', 'Unit layanan aktif', await n('SELECT COUNT(*) FROM unit WHERE aktif = 1 AND deleted_at IS NULL')],
    ['Master', 'Kamar / tempat tidur', `${await n('SELECT COUNT(*) FROM kamar WHERE deleted_at IS NULL')} / ${await n('SELECT COUNT(*) FROM tempat_tidur WHERE aktif = 1')}`],
    ['Master', 'Dokter (umum, spesialis, gigi)', await n("SELECT COUNT(*) FROM nakes WHERE profesi LIKE 'DOKTER%' AND deleted_at IS NULL")],
    ['Master', 'Nakes lain (perawat, bidan, farmasi, ...)', await n("SELECT COUNT(*) FROM nakes WHERE profesi NOT LIKE 'DOKTER%' AND deleted_at IS NULL")],
    ['Master', 'Jadwal praktik dokter (slot)', await n('SELECT COUNT(*) FROM jadwal_dokter WHERE aktif = 1')],
    ['Master', 'Penjamin / kontrak kerja sama', `${await n('SELECT COUNT(*) FROM penjamin WHERE deleted_at IS NULL')} / ${await n('SELECT COUNT(*) FROM kontrak_penjamin WHERE deleted_at IS NULL')}`],
    ['Master', 'Layanan / baris tarif', `${await n('SELECT COUNT(*) FROM layanan WHERE deleted_at IS NULL')} / ${await n('SELECT COUNT(*) FROM tarif_layanan')}`],
    ['Master', 'Parameter lab (ber-LOINC)', await n("SELECT COUNT(*) FROM lab_parameter WHERE loinc IS NOT NULL AND loinc <> ''")],
    ['Master', 'Paket layanan / paket MCU', `${await n("SELECT COUNT(*) FROM paket_layanan WHERE jenis = 'UMUM' AND deleted_at IS NULL")} / ${await n("SELECT COUNT(*) FROM paket_layanan WHERE jenis = 'MCU' AND deleted_at IS NULL")}`],
    ['Farmasi', 'Obat / BMHP', `${await n("SELECT COUNT(*) FROM barang WHERE jenis = 'OBAT' AND deleted_at IS NULL")} / ${await n("SELECT COUNT(*) FROM barang WHERE jenis IN ('BMHP','ALKES') AND deleted_at IS NULL")}`],
    ['Farmasi', 'Batch stok (gudang + depo)', await n('SELECT COUNT(*) FROM stok WHERE qty > 0')],
    ['Farmasi', 'Resep (diserahkan)', `${await n('SELECT COUNT(*) FROM resep')} (${await n("SELECT COUNT(*) FROM resep WHERE status = 'DISERAHKAN'")})`],
    ['SDM', 'Pegawai / kredensial STR-SIP', `${await n('SELECT COUNT(*) FROM sdm_pegawai WHERE deleted_at IS NULL')} / ${await n('SELECT COUNT(*) FROM sdm_kredensial')}`],
    ['SDM', 'Sel jadwal dinas', await n('SELECT COUNT(*) FROM sdm_jadwal')],
    ['Pelayanan', 'Pasien', await n('SELECT COUNT(*) FROM pasien WHERE deleted_at IS NULL')],
    ['Pelayanan', 'Kunjungan RJ / IGD / RI', `${await n("SELECT COUNT(*) FROM kunjungan WHERE jenis = 'RJ'")} / ${await n("SELECT COUNT(*) FROM kunjungan WHERE jenis = 'IGD'")} / ${await n("SELECT COUNT(*) FROM kunjungan WHERE jenis = 'RI'")}`],
    ['Pelayanan', 'Pasien sedang dirawat inap', await n("SELECT COUNT(*) FROM kunjungan WHERE jenis = 'RI' AND status NOT IN ('SELESAI','BATAL')")],
    ['Pelayanan', 'Antrean hari ini', await n('SELECT COUNT(*) FROM antrean WHERE tanggal = CURDATE()')],
    ['Rekam medis', 'TTV / asesmen / CPPT', `${await n('SELECT COUNT(*) FROM tanda_vital')} / ${await n('SELECT COUNT(*) FROM asesmen')} / ${await n('SELECT COUNT(*) FROM cppt')}`],
    ['Rekam medis', 'Diagnosis ICD-10 / tindakan', `${await n('SELECT COUNT(*) FROM diagnosa')} / ${await n('SELECT COUNT(*) FROM tindakan WHERE deleted_at IS NULL')}`],
    ['Rekam medis', 'Consent / surat / konsultasi', `${await n('SELECT COUNT(*) FROM consent')} / ${await n('SELECT COUNT(*) FROM surat')} / ${await n('SELECT COUNT(*) FROM konsul')}`],
    ['Penunjang', 'Order lab / radiologi (selesai)', `${await n("SELECT COUNT(*) FROM order_penunjang WHERE jenis = 'LAB'")} / ${await n("SELECT COUNT(*) FROM order_penunjang WHERE jenis = 'RADIOLOGI'")} (${await n("SELECT COUNT(*) FROM order_penunjang WHERE status = 'SELESAI'")})`],
    ['Rawat inap', 'eMAR jadwal / diberikan', `${await n('SELECT COUNT(*) FROM emar')} / ${await n("SELECT COUNT(*) FROM emar WHERE status = 'DIBERIKAN'")}`],
    ['Rawat inap', 'Order diet / visite DPJP', `${await n('SELECT COUNT(*) FROM diet_order')} / ${await n('SELECT COUNT(*) FROM visite')}`],
    ['Kasir', 'Tagihan (lunas) / pembayaran', `${await n('SELECT COUNT(*) FROM tagihan')} (${await n("SELECT COUNT(*) FROM tagihan WHERE status = 'LUNAS'")}) / ${await n('SELECT COUNT(*) FROM pembayaran')}`],
    ['Keuangan', 'Jurnal POSTED / aset tetap', `${await n("SELECT COUNT(*) FROM jurnal WHERE status = 'POSTED'")} / ${await n('SELECT COUNT(*) FROM aset_tetap')}`],
    ['Logistik', 'Pemasok / barang umum', `${await n('SELECT COUNT(*) FROM pemasok WHERE deleted_at IS NULL')} / ${await n("SELECT COUNT(*) FROM barang WHERE jenis IN ('NON_MEDIS','LINEN','GIZI') AND deleted_at IS NULL")}`],
    ['Logistik', 'PR / PO / permintaan unit', `${await n('SELECT COUNT(*) FROM logistik_pr')} / ${await n('SELECT COUNT(*) FROM logistik_po')} / ${await n('SELECT COUNT(*) FROM logistik_permintaan_unit')}`],
    ['Mutu', 'Capaian INM / insiden / risiko', `${await n('SELECT COUNT(*) FROM mutu_capaian')} / ${await n('SELECT COUNT(*) FROM ikp')} / ${await n('SELECT COUNT(*) FROM risiko_register')}`],
    ['Mutu', 'PPI / pengaduan / survei', `${await n('SELECT COUNT(*) FROM ppi_kejadian')} / ${await n('SELECT COUNT(*) FROM komplain')} / ${await n('SELECT COUNT(*) FROM survei_respon')}`],
    ['Lainnya', 'Alat medis / kalibrasi', `${await n('SELECT COUNT(*) FROM alat')} / ${await n('SELECT COUNT(*) FROM alat_kalibrasi')}`],
  ].map(([menu, data, jumlah]) => ({ menu, data, jumlah }));
  log.judul('RINGKASAN DATA (seluruh database)');
  tabel(baris, [{ key: 'menu', label: 'Menu' }, { key: 'data', label: 'Data' }, { key: 'jumlah', label: 'Jumlah', kanan: true }]);

  log.judul('AKUN DEMO');
  const akun = [{ username: 'demo.admin', peran: 'SUPERADMIN', nama: 'Admin Demo' }, ...daftarAkun()];
  tabel(akun.map((a) => ({ ...a })), [{ key: 'username', label: 'Username' }, { key: 'peran', label: 'Peran' }, { key: 'nama', label: 'Nama' }]);
  console.log(`\n🔐 Password SEMUA akun demo: ${password}${process.env.DEMO_PASSWORD ? ' (dari DEMO_PASSWORD)' : ' (bawaan — ganti dengan env DEMO_PASSWORD)'}`);
  console.log(`📅 Tanggal acuan: ${hariIniNyata()}. Jalankan ulang kapan saja: langkah yang sudah ada dilewati.`);
  console.log('✅ Data demo selesai.\n');
}

main()
  .catch((err) => {
    console.error(`\n❌ Gagal: ${err.message}`);
    if (process.env.DEBUG) console.error(err.stack);
    console.error('   Perbaiki penyebabnya lalu jalankan ulang — langkah yang sudah berhasil tidak diulang.');
    process.exitCode = 1;
  })
  .finally(() => {
    if (server) server.close();
    // Modul backend (pekerja latar: wilayah, SATUSEHAT, notifikasi) menahan event loop → akhiri proses.
    setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref();
    if (server) setTimeout(() => process.exit(process.exitCode ?? 0), 1500);
  });
