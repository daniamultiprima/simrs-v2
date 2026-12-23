#!/usr/bin/env node
/**
 * SIAPKAN DATA DEMO RSIA (penjualan SIMRS ke RS Ibu & Anak) — dijalankan DI SERVER DEMO setelah reset-demo.sh.
 *
 *   node siapkan-demo-rsia.mjs [--base http://127.0.0.1:4210/api/v1] [--db simrs_demo]
 *
 * Semua tanggal RELATIF terhadap HARI INI (Asia/Jakarta) = H.
 *
 *  0. Master (admin)   : kode ICD-10 obstetri/neonatal yang belum ada, ICD-9-CM bawaan (CMS v32),
 *                        mapping DPJP BPJS dr. Rina/dr. Budi/dr. Steven, jadwal praktik HARI INI dr. Rina & dr. Budi.
 *  A. Ny. GHINA ASSYIFA (BPJS PBI kelas 3, G1P0A0, letak sungsang)
 *     A1. H-7 RJ Poli Kebidanan dr. Rina: rujukan FKTP + SEP RJ, TTV, kehamilan + ANC 10T (bidan), CPPT, diagnosis
 *         O32.1/Z36 + USG, e-resep TTD & kalsium, SPRI (dokter), telaah→siapkan→serahkan (apoteker), pulang
 *         → SATUSEHAT (INTI + KIA/ANC) & klaim E-Klaim RJ (koding → grouper).
 *     A2. H-1 RI (SPRI) Ruang Melati kelas III + SEP RI, consent SC & anestesi (TTD), jadwal & laporan operasi SC
 *         (74.1, spinal), kelahiran bayi perempuan 3.150 g 09:40 (bayi otomatis terdaftar + kunjungan rawat gabung),
 *         Robson grup 6, CPPT pascaoperasi, diagnosis O32.1 + Z37.0, prosedur 74.1, TTV, nifas KF1, resep pascaoperasi.
 *         Kunjungan RI ibu DIBIARKAN "DILAYANI" (presenter memulangkan langsung → SATUSEHAT + E-Klaim).
 *     A3. By. Ny. GHINA ASSYIFA: BBL esensial (IMD, vit K1, salep mata, HB0), SHK (sesuai umur jam), KN1, CPPT Sp.A, Z38.0.
 *         Bayi SENGAJA belum punya IHS SATUSEHAT (presenter mendaftarkan lewat NIK ibu).
 *  B. Ny. SONIA HERDIANTI (umum, nifas hari ke-10): pasien + akun portal (password) + sesi telekonsultasi HARI INI
 *     ±40 menit dari sekarang dengan dr. Rina, persetujuan telemedis dari portal. Sesi TIDAK diselesaikan.
 *  C. Ny. SALSABILLA ANJANI RIZKI: TIDAK dibuat — hanya cek peserta VClaim (simulator) via endpoint SIMRS.
 *
 * Catatan waktu mundur (H-7 / H-1): API SIMRS mencatat waktu daftar/admisi/telaah/TTD consent = "sekarang" dan tidak
 * punya endpoint pencatatan mundur. Isian klinis yang menerima waktu (TTV, CPPT, ANC, nifas, kelahiran, OK, BBL, KN)
 * dikirim dengan waktu riil lewat API; sisanya DIGESER lewat SQL (fungsi geser()) — hanya kolom waktu milik kunjungan
 * demo yang dibuat skrip ini, sebelum data dikirim ke SATUSEHAT (fase INTI memakai waktu kunjungan dari DB).
 *
 * Akun: daftar.yusuf (pendaftaran/SEP), bd.nurhayati & bd.wulan (bidan), dr.rina (Sp.OG), dr.steven (Sp.An),
 * dr.budi (Sp.A), apt.fajar (apoteker), koder.maya (koder), admin (master). Password demo: demo12345.
 * Keluar dengan kode ≠ 0 bila langkah kritis gagal.
 */
import { execFileSync } from 'node:child_process';

// -----------------------------------------------------------------------------
// Argumen & konstanta
// -----------------------------------------------------------------------------
const argv = process.argv.slice(2);
const opsi = (n, bawaan) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : bawaan;
};
const BASE = opsi('base', process.env.SIMRS_BASE ?? 'http://127.0.0.1:4210/api/v1').replace(/\/$/, '');
const DB = opsi('db', 'simrs_demo');
const PW = process.env.DEMO_PW ?? 'demo12345';

const UNIT = { POLI_KEB: 14, POLI_ANAK: 13, MELATI: 17, MAWAR: 18, OK1: 2, DEPO_RJ: 22, DEPO_RI: 23 };
const NAKES = { RINA: 4, BUDI: 3, STEVEN: 10, WULAN: 17, NURHAYATI: 18 };
const PENJAMIN = { UMUM: 1, BPJS: 2 };
const KELAS_III = 5;
const DPJP_BPJS = { [NAKES.RINA]: '31486', [NAKES.BUDI]: '31487', [NAKES.STEVEN]: '31488' }; // kode HFIS tiruan (simulator)
const BARANG = { TTD: 117, KALSIUM: 118, PARASETAMOL: 1, ASAM_MEFENAMAT: 72 };
const PNG_TTD = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const GHINA = { nik: '9104224606000005', noka: '0002214477002', nama: 'GHINA ASSYIFA', lahir: '2000-06-06', hp: '081277001002' };
const SONIA = { nik: '9201394901000008', nama: 'SONIA HERDIANTI', lahir: '2000-01-09', hp: '081277001003' };
const SALSA = { nik: '9204014804000002', nama: 'SALSABILLA ANJANI RIZKI' };
const PORTAL_PW_SEMENTARA = 'Sementara2026';
const PORTAL_PW_SONIA = 'Sonia2026demo';

// -----------------------------------------------------------------------------
// Waktu (Asia/Jakarta, UTC+7 tanpa DST)
// -----------------------------------------------------------------------------
const p2 = (n) => String(n).padStart(2, '0');
const jkt = (ms = Date.now()) => new Date(ms + 7 * 3_600_000); // baca dengan getUTC*
const fmtTgl = (d) => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
const fmtWkt = (d) => `${fmtTgl(d)} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
const tgl = (offsetHari = 0) => fmtTgl(jkt(Date.now() + offsetHari * 86_400_000));
/** "H-1 09:40" → 'YYYY-MM-DD 09:40:00' */
const w = (offsetHari, jam) => `${tgl(offsetHari)} ${jam.length === 5 ? `${jam}:00` : jam}`;
const kiniWkt = () => fmtWkt(jkt());
const msDari = (s) => Date.parse(`${s.replace(' ', 'T')}+07:00`);
const sudahLewat = (s, margin = 0) => msDari(s) <= Date.now() - margin * 60_000;
const hariIso = () => jkt().getUTCDay() || 7; // 1 = Senin … 7 = Minggu
const H = 0;

// -----------------------------------------------------------------------------
// Log & kegagalan
// -----------------------------------------------------------------------------
let jumlahGagal = 0;
const ringkasan = [];
class GagalKritis extends Error {}
const log = (...a) => console.log(...a);
const judul = (t) => log(`\n=== ${t} ===`);
function catat(ok, label, status, info = '') {
  if (!ok) jumlahGagal++;
  log(`${ok ? '✓' : '✗'} ${label}${status ? ` [HTTP ${status}]` : ''}${info ? ` — ${info}` : ''}`);
}

// -----------------------------------------------------------------------------
// MySQL (hanya untuk baca, geser waktu mundur, dan verifikasi)
// -----------------------------------------------------------------------------
function sql(q) {
  const out = execFileSync('mysql', [DB, '-N', '-B', '-e', q], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return out.split('\n').filter((l) => l.length).map((l) => l.split('\t').map((v) => (v === 'NULL' ? null : v)));
}
const sql1 = (q) => sql(q)[0]?.[0] ?? null;
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const dbNow = () => sql1('SELECT NOW()');

/** Tabel ber-kolom kunjungan_id + kolom tanggal/waktu yang ikut digeser (dibaca sekali dari information_schema). */
const KECUALI = /^(satusehat_|ai_|akses_rm_log$|hl7_pesan$|tempat_tidur$|survei_|imaging_pantau$|rujukan_satusehat_masuk$|apm_sesi_sep$|kunjungan_penjamin_riwayat$|tele_sesi$|surveilans_kasus$|audit)/;
let TABEL_GESER = null;
function tabelGeser() {
  if (TABEL_GESER) return TABEL_GESER;
  const rows = sql(`SELECT c.TABLE_NAME, c2.COLUMN_NAME, c2.DATA_TYPE FROM information_schema.COLUMNS c
      JOIN information_schema.COLUMNS c2 ON c2.TABLE_SCHEMA = c.TABLE_SCHEMA AND c2.TABLE_NAME = c.TABLE_NAME AND c2.DATA_TYPE IN ('datetime','timestamp','date')
      JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME AND t.TABLE_TYPE = 'BASE TABLE'
     WHERE c.TABLE_SCHEMA = '${esc(DB)}' AND c.COLUMN_NAME = 'kunjungan_id' AND c2.COLUMN_NAME NOT IN ('deleted_at')`);
  const m = new Map();
  for (const [t, c, tipe] of rows) {
    if (KECUALI.test(t)) continue;
    if (!m.has(t)) m.set(t, []);
    m.get(t).push([c, tipe]);
  }
  TABEL_GESER = m;
  return m;
}
/** SET kolom = geser(kolom) — nilai disisipkan literal (variabel sesi MySQL tidak dipakai agar urutan evaluasi pasti). */
const setGeser = (kolom, sejak, target, alias = '') => {
  const d = Math.round((msDari(sejak) - msDari(target)) / 1000);
  const s = `'${esc(sejak)}'`;
  return kolom
    .map(([c, tipe]) => (tipe === 'date'
      ? `${alias}${c} = IF(${alias}${c} = DATE(${s}), DATE('${esc(target)}'), ${alias}${c})`
      : `${alias}${c} = IF(${alias}${c} >= ${s}, ${alias}${c} - INTERVAL ${d} SECOND, ${alias}${c})`))
    .join(', ');
};

/**
 * Geser waktu MUNDUR seluruh catatan kunjungan `kid` yang tercatat sejak `sejak` (waktu DB): t → target + (t − sejak).
 * Waktu yang sudah dikirim eksplisit ke API (lebih tua dari `sejak`) tidak tersentuh; kolom DATE = tanggal `sejak` → tanggal target.
 */
function geser(kid, sejak, target, label) {
  const st = [];
  // Antrean unik per (tanggal, jenis, unit, nomor): nomor dipindah ke urutan berikutnya pada tanggal target.
  const tglSejak = sejak.slice(0, 10);
  const tglTarget = target.slice(0, 10);
  if (tglSejak !== tglTarget) {
    for (const [aid, jenis, unit] of sql(`SELECT id, jenis, IFNULL(unit_id, 0) FROM antrean WHERE kunjungan_id = ${Number(kid)} AND tanggal = '${tglSejak}'`)) {
      const n = Number(sql1(`SELECT IFNULL(MAX(nomor), 0) + 1 FROM antrean WHERE tanggal = '${tglTarget}' AND jenis = '${esc(jenis)}' AND IFNULL(unit_id, 0) = ${Number(unit)}`));
      st.push(`UPDATE antrean SET tanggal = '${tglTarget}', nomor = ${n}, kode = CONCAT(SUBSTRING_INDEX(kode, '-', 1), '-', LPAD(${n}, 3, '0')) WHERE id = ${Number(aid)}`);
    }
  }
  st.push(`UPDATE kunjungan SET ${setGeser([['waktu_daftar', 'datetime'], ['waktu_mulai', 'datetime'], ['waktu_selesai', 'datetime'], ['waktu_dokter_at', 'datetime'], ['keputusan_rawat_at', 'datetime'], ['created_at', 'datetime'], ['updated_at', 'datetime']], sejak, target)} WHERE id = ${Number(kid)}`);
  for (const [t, kolom] of tabelGeser()) st.push(`UPDATE \`${t}\` SET ${setGeser(kolom, sejak, target)} WHERE kunjungan_id = ${Number(kid)}`);
  st.push(`UPDATE tagihan_item ti JOIN tagihan tg ON tg.id = ti.tagihan_id SET ${setGeser([['waktu', 'datetime'], ['created_at', 'datetime']], sejak, target, 'ti.')} WHERE tg.kunjungan_id = ${Number(kid)}`);
  st.push(`UPDATE laporan_operasi lo JOIN jadwal_operasi j ON j.id = lo.jadwal_id SET ${setGeser([['created_at', 'datetime'], ['updated_at', 'datetime']], sejak, target, 'lo.')} WHERE j.kunjungan_id = ${Number(kid)}`);
  try {
    sql(`${st.join(';\n')};`);
    catat(true, `geser waktu kunjungan ${kid} → ${target}${label ? ` (${label})` : ''}`);
  } catch (e) {
    catat(false, `geser waktu kunjungan ${kid}`, null, String(e.stderr ?? e.message).slice(0, 300));
    throw new GagalKritis('geser waktu gagal');
  }
}
/**
 * No. registrasi memuat tanggal daftar (RJ-YYYYMMDD-NNNN). Kunjungan yang digeser mundur diberi nomor pada tanggal
 * targetnya. Nomor urut dibuat UNIK PER JALANNYA SKRIP (≥ 1000, dari menit saat ini): No. registrasi = identifier
 * Encounter SATUSEHAT, dan sandbox menyimpan data dari demo sebelumnya — nomor yang sama setelah reset akan
 * ditolak "Found duplicate resource: Encounter".
 */
function gantiNoReg(kid, tanggal, offset = 0) {
  const [noLama, jenis] = sql(`SELECT no_registrasi, jenis FROM kunjungan WHERE id = ${Number(kid)}`)[0];
  const awal = `${jenis}-${tanggal.replace(/-/g, '')}-`;
  if (noLama.startsWith(awal)) return noLama;
  const maks = Number(sql1(`SELECT IFNULL(MAX(CAST(SUBSTRING_INDEX(no_registrasi, '-', -1) AS UNSIGNED)), 0) FROM kunjungan WHERE no_registrasi LIKE '${awal}%'`));
  const lebar = (noLama.split('-').pop() ?? '0001').length;
  const unik = 1000 + (Math.floor(Date.now() / 60_000) % 8000) + offset;
  const baru = `${awal}${String(Math.max(maks + 1, unik)).padStart(Math.max(lebar, 4), '0')}`;
  sql(`UPDATE kunjungan SET no_registrasi = '${baru}' WHERE id = ${Number(kid)}`);
  catat(true, `No. registrasi ${noLama} → ${baru}`);
  return baru;
}

/** Geser kolom waktu satu baris tabel apa pun (mis. pasien.created_at). */
function geserBaris(tabel, id, kolom, sejak, target) {
  sql(`UPDATE \`${tabel}\` SET ${setGeser(kolom.map((c) => [c, 'datetime']), sejak, target)} WHERE id = ${Number(id)}`);
}

// -----------------------------------------------------------------------------
// Klien API (cookie per akun)
// -----------------------------------------------------------------------------
const jar = new Map();
function simpanCookie(kunci, res) {
  const sc = res.headers.getSetCookie?.() ?? [];
  if (!sc.length) return;
  const m = new Map((jar.get(kunci) ?? '').split('; ').filter(Boolean).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
  for (const c of sc) {
    const kv = c.split(';')[0];
    const i = kv.indexOf('=');
    m.set(kv.slice(0, i), kv.slice(i + 1));
  }
  jar.set(kunci, [...m].map(([k, v]) => `${k}=${v}`).join('; '));
}
async function mentah(kunci, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'simrs', cookie: jar.get(kunci) ?? '' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  simpanCookie(kunci, res);
  const j = await res.json().catch(() => null);
  return { status: res.status, data: j?.data, error: j?.error ?? (res.ok ? null : j), meta: j?.meta };
}
async function login(user) {
  const r = await mentah(user, 'POST', '/auth/login', { username: user, password: PW });
  if (r.status !== 200) throw new GagalKritis(`login ${user} gagal (HTTP ${r.status}: ${JSON.stringify(r.error).slice(0, 200)})`);
}
/** Panggil API sebagai `user` (login otomatis). */
async function api(user, method, path, body) {
  // Kunci "portal:*" = sesi portal pasien (cookie dari POST /portal/login), bukan akun petugas.
  if (user.startsWith('portal:')) return mentah(user, method, path, body);
  if (!jar.has(user)) await login(user);
  let r = await mentah(user, method, path, body);
  if (r.status === 401) {
    await login(user);
    r = await mentah(user, method, path, body);
  }
  return r;
}
const galat = (r) => {
  const e = r.error;
  if (!e) return '';
  const det = e.details ? ` ${JSON.stringify(e.details)}` : '';
  return `${e.message ?? JSON.stringify(e)}${det}`.slice(0, 500);
};
/**
 * Satu langkah API yang dicatat. kritis=true → gagal menghentikan skrip.
 * `terima`: status yang dianggap berhasil (mis. 409 "sudah ada").
 */
async function langkah(label, user, method, path, body, { kritis = true, terima = [], info } = {}) {
  const r = await api(user, method, path, body);
  const ok = (r.status >= 200 && r.status < 300) || terima.includes(r.status);
  catat(ok, `${label} (${user})`, r.status, ok ? (info ? info(r.data) : '') : galat(r));
  if (!ok && kritis) throw new GagalKritis(label);
  return ok ? r.data ?? {} : null;
}
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

// -----------------------------------------------------------------------------
// 0. MASTER
// -----------------------------------------------------------------------------
const ICD10_DEMO = [
  ['O32.1', 'Perawatan ibu karena presentasi bokong (letak sungsang)', 'Maternal care for breech presentation'],
  ['O34.2', 'Perawatan ibu karena parut uterus akibat operasi sebelumnya', 'Maternal care due to uterine scar from previous surgery'],
  ['O82.0', 'Persalinan dengan seksio sesarea elektif', 'Delivery by elective caesarean section'],
  ['O82.1', 'Persalinan dengan seksio sesarea darurat', 'Delivery by emergency caesarean section'],
  ['O91.1', 'Abses payudara terkait persalinan', 'Abscess of breast associated with childbirth'],
  ['O91.2', 'Mastitis nonpurulen terkait persalinan', 'Nonpurulent mastitis associated with childbirth'],
  ['O92.7', 'Gangguan laktasi lain dan tidak spesifik', 'Other and unspecified disorders of lactation'],
  ['O99.0', 'Anemia yang menyertai kehamilan, persalinan dan masa nifas', 'Anaemia complicating pregnancy, childbirth and the puerperium'],
  ['Z34.0', 'Pengawasan kehamilan pertama normal', 'Supervision of normal first pregnancy'],
  ['Z35.8', 'Pengawasan kehamilan risiko tinggi lainnya', 'Supervision of other high-risk pregnancies'],
  ['Z36', 'Skrining antenatal', 'Antenatal screening'],
  ['Z37.0', 'Hasil persalinan: lahir hidup tunggal', 'Single live birth'],
  ['Z38.0', 'Bayi tunggal, lahir di rumah sakit', 'Singleton, born in hospital'],
  ['Z39.2', 'Pemeriksaan rutin lanjutan pascapersalinan', 'Routine postpartum follow-up'],
  ['Z23.5', 'Perlunya imunisasi terhadap tetanus saja', 'Need for immunization against tetanus alone'],
  ['Z34.8', 'Pengawasan kehamilan normal lainnya', 'Supervision of other normal pregnancy'],
  ['Z00.1', 'Pemeriksaan kesehatan rutin anak', 'Routine child health examination'],
  ['P07.3', 'Bayi kurang bulan lainnya', 'Other preterm infants'],
  ['P59.9', 'Ikterus neonatorum, tidak spesifik', 'Neonatal jaundice, unspecified'],
];

async function siapkanMaster() {
  judul('0. MASTER & JADWAL (admin)');
  // ICD-10 obstetri/neonatal — master demo hanya berisi ±35 kode.
  const ada10 = new Set(sql(`SELECT kode FROM icd10 WHERE kode IN (${ICD10_DEMO.map(([k]) => `'${k}'`).join(',')})`).map((r) => r[0]));
  for (const [kode, nama, nama_en] of ICD10_DEMO) {
    if (ada10.has(kode)) continue;
    await langkah(`ICD-10 ${kode}`, 'admin', 'POST', '/master/icd/icd10', { kode, nama, nama_en }, { terima: [409] });
  }
  if (!ada10.size) log('  (kode ICD-10 obstetri ditambahkan ke master)');
  else log(`  ICD-10 sudah ada: ${[...ada10].join(', ')}`);
  // ICD-9-CM: impor data bawaan (CMS v32, domain publik) bila 74.1 belum ada.
  if (!sql1("SELECT kode FROM icd9cm WHERE kode = '74.1'")) {
    await langkah('ICD-9-CM bawaan (CMS v32)', 'admin', 'POST', '/master/icd/import', { jenis: 'icd9cm', format: 'bawaan', mode: 'commit' }, {
      info: (d) => `baru ${d.baru ?? '?'}, diperbarui ${d.diperbarui ?? '?'}`,
    });
  } else log('  ICD-9-CM 74.1 sudah ada');
  // Riwayat SATUSEHAT lintas fasyankes (tab RME "Riwayat SATUSEHAT") — aktif di demo (sandbox, data dummy).
  await langkah('aktifkan Riwayat SATUSEHAT (SATUSEHAT RME)', 'admin', 'PUT', '/sistem/integrasi/SATUSEHAT_RME', {
    aktif: true, mode: 'DEV', rahasia: {},
    konfigurasi: { riwayat_aktif: true, dasar_akses: 'LINGKUNGAN DEMO — SATUSEHAT sandbox Kemenkes (data dummy, bukan data pasien nyata)', masa_persetujuan_hari: 365, maks_entri: 50, kyc_aktif: false, kyc_base_url: 'https://api-satusehat-stg.dto.kemkes.go.id/kyc/v1', kyc_mode: 'JSON', batas_waktu_detik: 20 },
  }, { kritis: false });
  // KFA kalsium karbonat: kode 93026873 (TRIMAN) belum dikenal SATUSEHAT sandbox (rule 10024) → 93024286.
  for (const [bid, kfa] of [[BARANG.KALSIUM, '93024286']]) {
    const kini = sql1(`SELECT kfa_kode FROM barang WHERE id = ${bid}`);
    if (kini !== kfa) await langkah(`KFA barang ${bid}: ${kini} → ${kfa}`, 'admin', 'PATCH', `/master/barang/${bid}`, { kfa_kode: kfa }, { kritis: false });
  }
  // Kode DPJP BPJS (SEP RJ / SPRI wajib kode dokter).
  for (const [nid, kode] of Object.entries(DPJP_BPJS)) {
    const kini = sql1(`SELECT kode_bpjs FROM nakes WHERE id = ${Number(nid)}`);
    if (kini) continue;
    await langkah(`mapping DPJP BPJS nakes ${nid} = ${kode}`, 'admin', 'PATCH', `/bpjs/mapping/dokter/${nid}`, { kode_bpjs: kode }, { kritis: false });
  }
  // Dokter lain (dr. Andi IGD, Sp.PD, dst.) juga diberi kode DPJP tiruan agar SEP/iCare/SPRI tidak ditolak di demo.
  const tanpaKode = sql(`SELECT id FROM nakes WHERE aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI') AND (kode_bpjs IS NULL OR kode_bpjs = '') ORDER BY id`);
  for (const r of tanpaKode) {
    const nid = Number(r.id ?? r[0] ?? r);
    if (!nid) continue;
    await langkah(`mapping DPJP BPJS nakes ${nid} = ${31500 + nid}`, 'admin', 'PATCH', `/bpjs/mapping/dokter/${nid}`, { kode_bpjs: String(31500 + nid) }, { kritis: false });
  }
  // D. Jadwal praktik HARI INI dr. Rina (Poli Kebidanan) & dr. Budi (Poli Anak).
  const hari = hariIso();
  for (const [nakes, unit, nama] of [[NAKES.RINA, UNIT.POLI_KEB, 'dr. Rina — Poli Kebidanan'], [NAKES.BUDI, UNIT.POLI_ANAK, 'dr. Budi — Poli Anak']]) {
    const r = await api('admin', 'GET', `/master/jadwal-dokter?nakes_id=${nakes}&unit_id=${unit}&hari=${hari}&limit=20`);
    const rows = Array.isArray(r.data) ? r.data : r.data?.rows ?? [];
    const aktif = rows.find((j) => Number(j.aktif) === 1 && Number(j.hari) === hari);
    if (aktif) {
      if (Number(aktif.kuota) < 30 || String(aktif.jam_selesai).slice(0, 5) < '21:00') {
        await langkah(`jadwal ${nama} (perbarui kuota/jam)`, 'admin', 'PATCH', `/master/jadwal-dokter/${aktif.id}`, { kuota: Math.max(60, Number(aktif.kuota)), kuota_jkn: Math.min(Number(aktif.kuota_jkn), 40), jam_selesai: '21:00' }, { kritis: false });
      } else catat(true, `jadwal ${nama} hari ini sudah ada`, null, `${String(aktif.jam_mulai).slice(0, 5)}–${String(aktif.jam_selesai).slice(0, 5)}, kuota ${aktif.kuota}`);
    } else {
      await langkah(`jadwal ${nama} hari ke-${hari}`, 'admin', 'POST', '/master/jadwal-dokter', { nakes_id: nakes, unit_id: unit, hari, jam_mulai: '07:00', jam_selesai: '21:00', kuota: 60, kuota_jkn: 40, aktif: true });
    }
  }
}

// -----------------------------------------------------------------------------
// Pasien
// -----------------------------------------------------------------------------
async function cariPasien(nik) {
  const r = await api('daftar.yusuf', 'GET', `/pasien?q=${nik}`);
  return (r.data ?? []).find((p) => p.nik === nik || String(p.nik ?? '').endsWith(nik.slice(-4))) ?? null;
}

async function pasienGhina() {
  const ada = await cariPasien(GHINA.nik);
  if (ada) {
    catat(true, `pasien ${GHINA.nama} sudah ada`, null, `RM ${ada.no_rm}`);
    return { pasien: ada, baru: false };
  }
  const p = await langkah(`daftar pasien baru ${GHINA.nama}`, 'daftar.yusuf', 'POST', '/pasien', {
    nik: GHINA.nik, no_bpjs: GHINA.noka, nama: GHINA.nama, jenis_kelamin: 'P', tempat_lahir: 'BATAM', tanggal_lahir: GHINA.lahir,
    golongan_darah: 'O', rhesus: '+', agama: 'Islam', pendidikan: 'SMA', pekerjaan: 'Ibu Rumah Tangga', status_kawin: 'Kawin', suku: 'Melayu',
    bahasa: 'Indonesia', nama_ibu: 'NURAINI', no_hp: GHINA.hp, alamat: 'Perumahan Belian Indah Blok C No. 12', rt: '003', rw: '007',
    kelurahan_kode: '2171101004', kode_pos: '29464', penjamin_id: PENJAMIN.BPJS, alergi: null,
    kontak: [{ nama: 'RIZAL FAHMI', hubungan: 'SUAMI', no_hp: '081277001012', alamat: 'Perumahan Belian Indah Blok C No. 12', is_penanggung: true }],
  }, { info: (d) => `id ${d.id}, RM ${d.no_rm}` });
  return { pasien: p, baru: true };
}

async function pasienSonia() {
  const ada = await cariPasien(SONIA.nik);
  if (ada) {
    catat(true, `pasien ${SONIA.nama} sudah ada`, null, `RM ${ada.no_rm}`);
    return ada;
  }
  return langkah(`daftar pasien baru ${SONIA.nama}`, 'daftar.yusuf', 'POST', '/pasien', {
    nik: SONIA.nik, nama: SONIA.nama, jenis_kelamin: 'P', tempat_lahir: 'BATAM', tanggal_lahir: SONIA.lahir, golongan_darah: 'A', rhesus: '+',
    agama: 'Islam', pendidikan: 'S1', pekerjaan: 'Karyawan Swasta', status_kawin: 'Kawin', bahasa: 'Indonesia', nama_ibu: 'RATNA SARI',
    no_hp: SONIA.hp, email: 'sonia.herdianti@contoh.id', alamat: 'Jl. Teluk Tering Raya No. 8', rt: '002', rw: '004', kelurahan_kode: '2171101003',
    kode_pos: '29461', penjamin_id: PENJAMIN.UMUM,
    kontak: [{ nama: 'ANDRI PRATAMA', hubungan: 'SUAMI', no_hp: '081277001013', alamat: 'Jl. Teluk Tering Raya No. 8', is_penanggung: true }],
  }, { info: (d) => `id ${d.id}, RM ${d.no_rm}` });
}

/** Terbitkan SEP lewat endpoint SIMRS (draft dari kunjungan + isian petugas). */
async function terbitkanSep(kid, isian, label) {
  const draft = await langkah(`draft SEP ${label}`, 'daftar.yusuf', 'GET', `/bpjs/sep/draft/${kid}`, undefined);
  const { _info, ...d } = draft;
  const body = { ...d, ...isian, rujukan: { ...d.rujukan, ...(isian.rujukan ?? {}) }, poli: { ...d.poli, ...(isian.poli ?? {}) }, klsRawat: { ...d.klsRawat, ...(isian.klsRawat ?? {}) } };
  let r = await api('daftar.yusuf', 'POST', '/bpjs/sep', body);
  if (r.status === 409 && r.error?.code === 'BIOMETRIK_BELUM') {
    log(`  (gerbang biometrik: ${r.error.message}) → kirim alasan pengecualian`);
    r = await api('daftar.yusuf', 'POST', '/bpjs/sep', { ...body, biometrik: { alasan_kode: 'LAINNYA', alasan_teks: 'Data demo: validasi biometrik dilakukan di alat FRISTA' } });
  }
  const ok = r.status === 201 || r.status === 200;
  catat(ok, `terbit SEP ${label} (daftar.yusuf)`, r.status, ok ? `No. SEP ${r.data.noSep}${r.data.biometrik?.peringatan ? ` · ${r.data.biometrik.peringatan}` : ''}` : galat(r));
  if (!ok) throw new GagalKritis(`SEP ${label}`);
  return r.data.noSep;
}

// -----------------------------------------------------------------------------
// A1. H-7 — RJ Poli Kebidanan (ANC + rencana SC)
// -----------------------------------------------------------------------------
async function ceritaGhinaRJ(pasien, pasienBaru) {
  judul('A1. H-7 — Ny. GHINA ASSYIFA: RJ Poli Kebidanan dr. Rina (BPJS, rujukan FKTP)');
  const pid = pasien.id;
  const peserta = await langkah('cek peserta VClaim', 'daftar.yusuf', 'GET', `/bpjs/peserta?noka=${GHINA.noka}&tgl=${tgl(-7)}`, undefined, {
    info: (d) => `${d.nama} · ${d.jenisPeserta} · hak ${d.hakKelas} · ${d.status}`,
  });
  const rujukanList = await langkah('daftar rujukan FKTP peserta', 'daftar.yusuf', 'GET', `/bpjs/rujukan?noka=${GHINA.noka}&multi=1`, undefined, {
    info: (d) => d.map((x) => `${x.noKunjungan} (${x.poliRujukan?.kode}, ${x.diagnosa?.kode})`).join('; '),
  });
  const rujukan = rujukanList.find((x) => x.poliRujukan?.kode === 'OBG') ?? rujukanList[0];
  const tglRujukan = rujukan.tglKunjungan && rujukan.tglKunjungan <= tgl(-7) ? rujukan.tglKunjungan : tgl(-10);

  const sejak = dbNow();
  const k = await langkah('daftar kunjungan RJ Poli Kebidanan', 'daftar.yusuf', 'POST', '/kunjungan', {
    pasien_id: pid, jenis: 'RJ', unit_id: UNIT.POLI_KEB, dokter_id: NAKES.RINA, penjamin_id: PENJAMIN.BPJS, cara_masuk: 'RUJUKAN_FKTP',
    perujuk: rujukan.provPerujuk?.nama ?? peserta.faskes ?? 'KLINIK PRATAMA BUNDA SEHAT', no_rujukan: rujukan.noKunjungan, no_kartu: GHINA.noka,
    keluhan_utama: 'Hamil 37 minggu, dirujuk FKTP karena letak sungsang pada USG. Gerak janin aktif, tidak ada keluar air/darah.', abaikan_kuota: true,
  }, { info: (d) => `id ${d.id}, ${d.no_registrasi}, antrean ${d.antrean?.kode ?? '-'}` });
  const kid = k.id;
  const noSep = await terbitkanSep(kid, {
    tglSep: tgl(-7), diagAwal: 'O32.1', catatan: 'Rujukan FKTP — hamil 37 minggu letak sungsang',
    rujukan: { asalRujukan: '1', tglRujukan, noRujukan: rujukan.noKunjungan, ppkRujukan: rujukan.provPerujuk?.kode ?? peserta.kodeFaskes ?? '' },
    poli: { tujuan: 'OBG', eksekutif: '0' }, dpjpLayan: DPJP_BPJS[NAKES.RINA], noTelp: GHINA.hp, klsRawat: { klsRawatHak: '3' },
  }, 'RJ');
  await langkah('mulai dilayani', 'bd.nurhayati', 'POST', `/kunjungan/${kid}/mulai`);
  geser(kid, sejak, w(-7, '08:15'), 'pendaftaran & SEP H-7 08:15');
  gantiNoReg(kid, tgl(-7));
  if (pasienBaru) geserBaris('pasien', pid, ['created_at', 'updated_at'], sejak, w(-7, '08:10'));

  // ---- Bidan: TTV, kehamilan, ANC 10T ----
  await langkah('TTV (bidan)', 'bd.nurhayati', 'POST', `/rme/kunjungan/${kid}/ttv`, {
    waktu: w(-7, '08:40'), sistolik: 112, diastolik: 72, nadi: 86, respirasi: 18, suhu: 36.6, spo2: 99, kesadaran: 'ALERT', skala_nyeri: 0,
    berat_badan: 64.5, tinggi_badan: 156, catatan: 'Hamil 37 minggu, keadaan umum baik',
  });
  const hpht = tgl(-268); // UK 37+2 mg pada H-7, 38+1 mg pada H-1
  const keh = await langkah('episode kehamilan G1P0A0 (bidan)', 'bd.nurhayati', 'POST', `/kia-maternal/kunjungan/${kid}/kehamilan`, {
    gravida: 1, partus: 0, abortus: 0, hidup: 0, hpht, hpl_dasar: 'HPHT', tb_cm: 156, bb_sebelum_hamil: 52, golongan_darah: 'O', rhesus: 'POSITIF',
    riwayat_obstetri: [], riwayat_penyakit: 'Tidak ada riwayat hipertensi, diabetes, asma, maupun penyakit jantung. Tidak ada alergi obat.',
    kspr_item: ['SUNGSANG'], catatan: 'ANC rutin di Klinik Pratama Bunda Sehat (K1–K5); dirujuk karena letak sungsang UK 36 minggu.',
  }, { terima: [409], info: (d) => `id ${d.kehamilan?.id}, HPL ${d.kehamilan?.hpl}, KSPR ${d.kehamilan?.kspr_skor} (${d.kehamilan?.kspr_kategori})` });
  const kehId = keh?.kehamilan?.id ?? Number(sql1(`SELECT id FROM kia_kehamilan WHERE pasien_id = ${pid} AND status = 'AKTIF' ORDER BY id DESC LIMIT 1`));
  await langkah('ANC 10T (bidan)', 'bd.nurhayati', 'POST', `/kia-maternal/kunjungan/${kid}/anc`, {
    kehamilan_id: kehId, tanggal: tgl(-7), pemeriksa_id: NAKES.NURHAYATI, keluhan: 'Gerak janin aktif. Kadang nyeri ulu hati ringan. Rujukan FKTP: letak sungsang.',
    bb_kg: 64.5, td_sistolik: 112, td_diastolik: 72, lila_cm: 26, tfu_cm: 33, presentasi: 'BOKONG', djj: 144, edema: false,
    status_td: 'T4', td_diberikan: 'T5', ttd_diberikan_jumlah: 30, hb: 11.4, protein_urin: 'NEGATIF', gula_darah: 92,
    hiv: 'NONREAKTIF', sifilis: 'NONREAKTIF', hbsag: 'NONREAKTIF', golongan_darah: 'O', usg: true,
    usg_hasil: 'Janin tunggal hidup intrauterin, presentasi bokong murni (frank breech), DJJ 144×/menit, TBJ ±3.000 g, ketuban cukup (ICA 12), plasenta di korpus anterior grade II.',
    skrining_jiwa_instrumen: 'EPDS', skrining_jiwa_skor: 4, skrining_jiwa_hasil: 'NEGATIF',
    tatalaksana: 'Konsultasi dr. Sp.OG: letak sungsang primigravida aterm → rencana SC elektif UK 38 minggu (SPRI). Imunisasi Td ke-5, TTD 1×1 & kalsium 1×1.',
    konseling: ['TANDA_BAHAYA', 'P4K', 'IMD_ASI', 'KB_PASCASALIN', 'GIZI', 'TTD'], rujukan: false,
  }, { info: (d) => { const a = d.anc?.at(-1); return a ? `K${a.kunjungan_ke ?? '?'} · UK ${a.usia_kehamilan_minggu}+${a.usia_kehamilan_hari} mg · trimester ${a.trimester}` : ''; } });

  // ---- Dokter: CPPT, diagnosis, prosedur, e-resep, SPRI ----
  await langkah('CPPT SOAP (dr. Rina)', 'dr.rina', 'POST', `/rme/kunjungan/${kid}/cppt`, {
    waktu: w(-7, '09:20'),
    subjective: 'G1P0A0 hamil 37 minggu, rujukan FKTP karena letak sungsang. Gerak janin aktif. Tidak ada mules teratur, keluar air, maupun perdarahan.',
    objective: 'KU baik, TD 112/72, N 86, S 36,6 °C. TFU 33 cm, letak bokong, DJJ 144×/mnt. USG: janin tunggal hidup, presentasi bokong murni, TBJ ±3.000 g, ketuban cukup. Hb 11,4 g/dL, protein urin negatif.',
    assessment: 'G1P0A0 hamil 37 minggu janin tunggal hidup presentasi bokong (O32.1).',
    plan: 'Rencana SC elektif UK 38 minggu (H-1 rawat inap, SPRI). Konseling risiko persalinan sungsang pervaginam & pilihan ECV — pasien memilih SC. TTD 1×1, kalsium karbonat 1×1. Puasa 8 jam pra-operasi, datang ke admisi pukul 06.00.',
  });
  for (const [kode, tipe] of [['O32.1', 'PRIMER'], ['Z36', 'SEKUNDER']]) {
    await langkah(`diagnosis ${kode}`, 'dr.rina', 'POST', `/rme/kunjungan/${kid}/diagnosa`, { icd10_kode: kode, tipe, kasus: 'BARU' }, { terima: [409] });
  }
  await langkah('prosedur 88.78 USG uterus gravid', 'dr.rina', 'POST', `/rme/kunjungan/${kid}/prosedur`, { icd9_kode: '88.78', waktu: w(-7, '09:10'), dokter_id: NAKES.RINA }, { kritis: false });
  const resepBody = {
    kunjungan_id: kid, depo_id: UNIT.DEPO_RJ, catatan: 'Kehamilan 37 minggu',
    items: [
      { barang_id: BARANG.TTD, qty: 30, signa: '1×1 tablet malam sebelum tidur', rute: 'ORAL', catatan: 'Jangan diminum bersama teh/kopi/susu' },
      { barang_id: BARANG.KALSIUM, qty: 30, signa: '1×1 tablet pagi sesudah makan', rute: 'ORAL', catatan: 'Beri jarak ≥ 2 jam dari tablet tambah darah' },
    ],
  };
  let rr = await api('dr.rina', 'POST', '/farmasi/resep', resepBody);
  if (rr.status >= 400 && /cdss|interaksi|kontraindikasi|konfirmasi/i.test(JSON.stringify(rr.error ?? ''))) {
    log(`  (CDSS: ${galat(rr).slice(0, 160)}) → kirim ulang dengan alasan klinis`);
    rr = await api('dr.rina', 'POST', '/farmasi/resep', { ...resepBody, force: true, cdss_alasan: 'Diminum terpisah: TTD malam, kalsium pagi (jarak ≥ 2 jam) — sesuai pedoman ANC.' });
  }
  catat(rr.status === 201, 'e-resep TTD + kalsium karbonat (dr.rina)', rr.status, rr.status === 201 ? `${rr.data.no_resep} · CDSS ${rr.data.cdss?.length ?? 0} peringatan` : galat(rr));
  if (rr.status !== 201) throw new GagalKritis('resep RJ');
  const resepId = rr.data.id;
  const spri = await langkah('SPRI rencana rawat SC elektif H-1 (dr.rina)', 'dr.rina', 'POST', '/bpjs/spri', {
    kunjungan_id: kid, noKartu: GHINA.noka, kodeDokter: DPJP_BPJS[NAKES.RINA], poliKontrol: 'OBG', tglRencanaKontrol: tgl(-1),
  }, { info: (d) => `No. SPRI ${d.noSPRI}` });

  // ---- Farmasi: telaah → siapkan → serahkan ----
  const ya = (...k) => Object.fromEntries(k.map((x) => [x, true]));
  await langkah('telaah resep', 'apt.fajar', 'POST', `/farmasi/resep/${resepId}/telaah`, {
    telaah: {
      administratif: ya('identitas_pasien', 'identitas_dokter', 'tanggal_resep', 'paraf_dokter'),
      farmasetik: ya('nama_obat', 'bentuk_kekuatan', 'jumlah', 'aturan_pakai', 'stabilitas'),
      klinis: ya('ketepatan_indikasi', 'dosis', 'duplikasi', 'interaksi', 'kontraindikasi', 'alergi'),
    },
    catatan: 'Interaksi Fe–kalsium: diedukasi minum terpisah (TTD malam, kalsium pagi).',
  });
  await langkah('siapkan obat', 'apt.fajar', 'POST', `/farmasi/resep/${resepId}/siapkan`, { items: [], kekosongan: [] });
  await langkah('serahkan obat + PIO', 'apt.fajar', 'POST', `/farmasi/resep/${resepId}/serahkan`, {
    diterima_oleh: 'GHINA ASSYIFA (pasien)', identitas_dicek: true, pio: true, pio_catatan: 'TTD malam sebelum tidur, kalsium pagi; efek samping feses hitam/mual ringan; kontrol bila ada tanda bahaya.',
  });

  // ---- Geser catatan tanpa waktu eksplisit (diagnosis, resep, SPRI, antrean farmasi) ke pagi H-7, lalu pulang ----
  // Baris yang sudah digeser kini < `sejak`; baris baru (≥ `sejak`) dipetakan ke ±09:25 dengan urutan aslinya.
  geser(kid, sejak, w(-7, '09:25'), 'diagnosis/resep/SPRI ≈ H-7 09:25');
  sql(`UPDATE bpjs_dokumen SET created_at = '${w(-7, '09:30')}', updated_at = '${w(-7, '09:30')}' WHERE jenis = 'SPRI' AND no_kartu = '${GHINA.noka}' AND created_at >= '${esc(sejak)}'`);
  await langkah('pulang (selesai RJ)', 'dr.rina', 'POST', `/kunjungan/${kid}/pulang`, {
    cara_pulang: 'ATAS_PERSETUJUAN', keadaan_pulang: 'MEMBAIK', waktu_selesai: w(-7, '10:30'),
    catatan: `Rencana SC elektif ${tgl(-1)} — SPRI ${spri?.noSPRI ?? ''}`.trim(),
  }, { info: (d) => `status ${d.status}` });
  return { kid, noSep, noSpri: spri?.noSPRI, kehId, resepId };
}

// -----------------------------------------------------------------------------
// A2. H-1 — Rawat inap, SC, kelahiran
// -----------------------------------------------------------------------------
async function pilihBed() {
  const r = sql(`SELECT tt.id, km.unit_id, km.nama, tt.kode FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id
                  WHERE km.unit_id IN (${UNIT.MELATI}, ${UNIT.MAWAR}) AND km.kelas_id = ${KELAS_III} AND tt.status = 'KOSONG' AND tt.aktif = 1 AND km.aktif = 1
                  ORDER BY km.unit_id, tt.id LIMIT 1`)[0];
  if (!r) throw new GagalKritis('tidak ada bed kelas III kosong di Melati/Mawar');
  return { id: Number(r[0]), unit: Number(r[1]), nama: `${r[2]} — ${r[3]}` };
}

async function ceritaGhinaRI(pasien, rj) {
  judul('A2. H-1 — Ny. GHINA ASSYIFA: rawat inap (SPRI), SC elektif, kelahiran');
  const pid = pasien.id;
  const bed = await pilihBed();
  const sejak = dbNow();
  const ri = await langkah(`admisi RI ${bed.nama}`, 'daftar.yusuf', 'POST', '/rawat-inap/admit', {
    pasien_id: pid, unit_id: bed.unit, tempat_tidur_id: bed.id, dokter_id: NAKES.RINA, penjamin_id: PENJAMIN.BPJS, kelas_hak_id: KELAS_III,
    cara_masuk: 'KONTROL', no_kartu: GHINA.noka,
    keluhan_utama: `G1P0A0 hamil 38 minggu, letak sungsang — rencana SC elektif (SPRI ${rj.noSpri ?? ''})`.trim(),
    catatan: 'Puasa sejak 22.00. Persiapan SC elektif pukul 09.00.',
  }, { info: (d) => `id ${d.id}, ${d.no_registrasi}` });
  const kid = ri.id;
  const noSep = await terbitkanSep(kid, { tglSep: tgl(-1), diagAwal: 'O32.1', catatan: 'SC elektif — letak sungsang', noTelp: GHINA.hp, klsRawat: { klsRawatHak: '3' } }, 'RI');
  geser(kid, sejak, w(-1, '06:20'), 'admisi & SEP RI H-1 06:20');
  gantiNoReg(kid, tgl(-1));

  // ---- Pra-operasi: TTV & CPPT bidan ----
  await langkah('TTV pra-operasi (bidan)', 'bd.nurhayati', 'POST', `/rme/kunjungan/${kid}/ttv`, {
    waktu: w(-1, '06:35'), sistolik: 118, diastolik: 74, nadi: 84, respirasi: 18, suhu: 36.7, spo2: 99, kesadaran: 'ALERT', skala_nyeri: 1, berat_badan: 65, tinggi_badan: 156,
  });
  await langkah('CPPT bidan pra-operasi', 'bd.nurhayati', 'POST', `/rme/kunjungan/${kid}/cppt`, {
    waktu: w(-1, '06:50'),
    subjective: 'Pasien datang sesuai SPRI untuk SC elektif. Puasa sejak 22.00. Gerak janin aktif, tidak mules.',
    objective: 'TD 118/74, N 84, RR 18, S 36,7 °C, SpO2 99%. DJJ 142×/mnt. Infus RL terpasang, kateter urin terpasang, gelang identitas & gelang risiko terpasang.',
    assessment: 'G1P0A0 hamil 38 minggu letak sungsang, siap SC elektif.',
    plan: 'Antibiotik profilaksis Cefazolin 2 g IV 30–60 menit pra-insisi (di OK). Antar ke OK pukul 08.45. Lapor DPJP & anestesi.',
  });

  // ---- Persetujuan tindakan (SC & anestesi) ----
  const sejakC = dbNow();
  const tpl = await langkah('daftar template consent', 'dr.rina', 'GET', '/consent/template');
  const tSc = tpl.find((t) => t.kode === 'OBS_SC');
  const tAn = tpl.find((t) => t.kode === 'ANESTESI');
  const cSc = await langkah('consent SC (draf)', 'dr.rina', 'POST', '/consent', {
    template_id: tSc.id, pasien_id: pid, kunjungan_id: kid, dokter_id: NAKES.RINA,
    data: {
      diagnosis: 'G1P0A0 hamil 38 minggu, janin tunggal hidup, presentasi bokong (O32.1)',
      dasar_diagnosis: 'Pemeriksaan Leopold & USG: presentasi bokong murni, TBJ ±3.000 g, ketuban cukup',
      tindakan: 'Seksio sesarea elektif (SC transperitoneal profunda)',
      indikasi: 'Indikasi janin: letak sungsang pada primigravida aterm',
      kategori_urgensi: '4 — elektif (waktu sesuai ibu & tim)',
      tata_cara: 'Anestesi spinal; insisi Pfannenstiel; SC transperitoneal profunda; perkiraan lama ±60 menit',
      tujuan: 'Melahirkan bayi dengan aman dan menurunkan risiko trauma/asfiksia pada persalinan sungsang pervaginam',
      risiko: 'Perdarahan, infeksi luka operasi, cedera kandung kemih/usus, tromboemboli, perlengketan; risiko anestesi spinal (hipotensi, sakit kepala pascaspinal)',
      prognosis: 'Dubia ad bonam',
      alternatif: 'Persalinan sungsang pervaginam atau versi luar (ECV) — risiko asfiksia & trauma lahir lebih tinggi pada primigravida',
      biaya: 'Ditanggung BPJS Kesehatan (JKN) sesuai hak kelas 3',
    },
  }, { info: (d) => `id ${d.id}` });
  await langkah('consent SC ditandatangani', 'dr.rina', 'POST', `/consent/${cSc.id}/tandatangan`, {
    keputusan: 'SETUJU', penanda_tangan_nama: GHINA.nama, penanda_tangan_hubungan: 'Diri sendiri', saksi1_nama: 'RIZAL FAHMI', saksi2_nama: 'NURHAYATI LUBIS, A.Md.Keb',
    ttd_pasien: PNG_TTD, ttd_dokter: PNG_TTD, ttd_saksi1: PNG_TTD, ttd_saksi2: PNG_TTD,
  }, { info: (d) => d.status });
  if (tAn) {
    const cAn = await langkah('consent anestesi (draf)', 'dr.steven', 'POST', '/consent', {
      template_id: tAn.id, pasien_id: pid, kunjungan_id: kid, dokter_id: NAKES.STEVEN,
      data: {
        jenis_anestesi: 'Anestesi regional — spinal (subarachnoid block)', tindakan: 'Seksio sesarea elektif',
        risiko: 'Hipotensi, mual-muntah, menggigil, sakit kepala pascaspinal, blok tinggi (jarang), alergi obat', alternatif: 'Anestesi umum (risiko aspirasi & depresi napas bayi lebih tinggi)',
      },
    }, { kritis: false });
    if (cAn) {
      await langkah('consent anestesi ditandatangani', 'dr.steven', 'POST', `/consent/${cAn.id}/tandatangan`, {
        keputusan: 'SETUJU', penanda_tangan_nama: GHINA.nama, penanda_tangan_hubungan: 'Diri sendiri', saksi1_nama: 'RIZAL FAHMI', ttd_pasien: PNG_TTD, ttd_dokter: PNG_TTD, ttd_saksi1: PNG_TTD,
      }, { kritis: false });
    }
  }
  geser(kid, sejakC, w(-1, '07:10'), 'consent ditandatangani H-1 07:10');

  // ---- Kamar operasi ----
  const sejakOk = dbNow();
  let jadwal = null;
  for (const [i, tglOp] of [tgl(0), tgl(1), tgl(2)].entries()) {
    const r = await api('dr.rina', 'POST', '/kamar-operasi/jadwal', {
      kunjungan_id: kid, tanggal_operasi: tglOp, jam_mulai: '09:00', durasi_menit: 60, ruang_ok: UNIT.OK1, layanan_id: 73,
      jenis_tindakan: 'Seksio sesarea transperitoneal profunda (SC elektif)', dokter_operator_id: NAKES.RINA, dokter_anestesi_id: NAKES.STEVEN,
      jenis_anestesi: 'SPINAL', prioritas: 'ELEKTIF', keputusan_at: w(-1, '08:15'),
      catatan: 'Letak sungsang primigravida. Siapkan Cefazolin 2 g, oksitosin, Bupivacaine spinal heavy.',
    });
    if (r.status === 201) { jadwal = r.data; break; }
    if (r.status !== 409 || i === 2) { catat(false, 'jadwal operasi SC (dr.rina)', r.status, galat(r)); throw new GagalKritis('jadwal OK'); }
    log(`  (ruang OK ${tglOp} 09:00 bentrok — coba tanggal lain)`);
  }
  sql(`UPDATE jadwal_operasi SET tanggal_operasi = '${tgl(-1)}' WHERE id = ${Number(jadwal.id)}`); // elektif tidak boleh dijadwalkan mundur lewat API
  catat(true, 'jadwal operasi SC (dr.rina)', 201, `${jadwal.kodebooking}, OK1, ${tgl(-1)} 09:00 (tanggal digeser ke H-1)`);
  const jid = jadwal.id;
  const def = await langkah('definisi checklist WHO', 'dr.rina', 'GET', '/kamar-operasi/checklist-definisi');
  const centang = (fase) => ({ items: Object.fromEntries(def[fase].items.map((i) => [i.key, true])), selesai: true });
  await langkah('status PERSIAPAN', 'dr.rina', 'POST', `/kamar-operasi/jadwal/${jid}/status`, { status: 'PERSIAPAN', waktu: w(-1, '08:45') });
  await langkah('Sign In (dr. Steven)', 'dr.steven', 'PUT', `/kamar-operasi/jadwal/${jid}/checklist/sign_in`, { ...centang('sign_in'), catatan: 'ASA II. Alergi (-). Puasa 8 jam. Akses IV 18G, cairan siap.' });
  await langkah('Time Out (dr. Rina)', 'dr.rina', 'PUT', `/kamar-operasi/jadwal/${jid}/checklist/time_out`, { ...centang('time_out'), catatan: 'Cefazolin 2 g IV pukul 09.05 (≤ 60 menit pra-insisi).' });
  await langkah('status BERLANGSUNG (insisi 09:30)', 'dr.rina', 'POST', `/kamar-operasi/jadwal/${jid}/status`, { status: 'BERLANGSUNG', waktu: w(-1, '09:30') });

  // ---- Kelahiran (bayi otomatis jadi pasien + kunjungan rawat gabung) ----
  const lahir = await langkah('catat kelahiran bayi perempuan 3.150 g (bd.wulan)', 'bd.wulan', 'POST', `/kia/kunjungan/${kid}/kelahiran`, {
    waktu_lahir: w(-1, '09:40'), jenis_kelamin: 'P', status_lahir: 'HIDUP', berat_lahir_gram: 3150, panjang_badan_cm: 49, lingkar_kepala_cm: 34,
    usia_gestasi_minggu: 38, cara_lahir: 'SC', penolong_id: NAKES.RINA, apgar_1: 8, apgar_5: 9, imd: true, jumlah_bayi: 1, daftarkan_bayi: true, kunjungan_bayi: true,
    catatan: 'Lahir dengan SC elektif atas indikasi letak sungsang; bayi langsung menangis, tonus baik.',
  }, { info: (d) => `bayi ${d.bayi_nama} RM ${d.bayi_no_rm}, kunjungan ${d.bayi_no_registrasi}` });

  await langkah('laporan operasi & anestesi (dr. Rina)', 'dr.rina', 'PUT', `/kamar-operasi/jadwal/${jid}/laporan`, {
    diagnosa_pra: 'G1P0A0 hamil 38 minggu, janin tunggal hidup presentasi bokong (O32.1)',
    diagnosa_pasca: 'P1A0 post SC elektif a.i. letak sungsang; lahir bayi perempuan 3.150 g, PB 49 cm, A/S 8/9 (O32.1, Z37.0)',
    icd9_kode: '74.1', golongan_operasi: 'BESAR', spesialisasi_rl: 'OBGIN', asisten: 'Bd. Wulandari Puspitasari, A.Md.Keb',
    uraian_tindakan: '<p>Pasien dalam anestesi spinal, posisi terlentang, desinfeksi & drapping. Insisi Pfannenstiel ±10 cm. Plika vesikouterina dibuka, SBR diinsisi melintang (SC transperitoneal profunda). Bayi dilahirkan dengan manuver bokong pukul 09.40: perempuan, 3.150 g, PB 49 cm, A/S 8/9. Oksitosin 10 IU drip. Plasenta lahir lengkap dengan tarikan tali pusat terkendali. SBR dijahit 2 lapis, kontrol perdarahan, rongga abdomen dibersihkan, dinding abdomen ditutup lapis demi lapis, kulit subkutikuler.</p>',
    temuan: '<p>Presentasi bokong murni, ketuban jernih, plasenta di korpus anterior, uterus & adneksa normal.</p>',
    jaringan_pa: false, perdarahan_ml: 450, komplikasi: 'Tidak ada',
    anestesi: {
      asa: 'II', jenis: 'Spinal (SAB)',
      obat: 'Bupivacaine 0,5% spinal heavy 10 mg intratekal + fentanil 25 mcg; Cefazolin 2 g IV profilaksis 09.05; Oksitosin 10 IU IV drip pascalahir; Ondansetron 4 mg IV.',
      monitoring: 'TD 100–125/60–80, nadi 78–96, SpO2 98–100% udara ruang; blok setinggi T4; cairan RL 1.000 mL; urin 150 mL jernih.',
      catatan: 'Tanpa penyulit anestesi.',
    },
  });
  await langkah('Sign Out (bd. Nurhayati)', 'bd.nurhayati', 'PUT', `/kamar-operasi/jadwal/${jid}/checklist/sign_out`, { ...centang('sign_out'), catatan: 'Kasa & instrumen lengkap. Tidak ada spesimen.' });
  await langkah('status SELESAI 10:20', 'dr.rina', 'POST', `/kamar-operasi/jadwal/${jid}/status`, { status: 'SELESAI', waktu: w(-1, '10:20') });
  sql(`UPDATE jadwal_operasi SET checklist = JSON_SET(checklist, '$.sign_in.waktu', '${w(-1, '09:00')}', '$.time_out.waktu', '${w(-1, '09:25')}', '$.sign_out.waktu', '${w(-1, '10:15')}') WHERE id = ${Number(jid)}`);

  // ---- Robson (ringkasan persalinan) ----
  await langkah('ringkasan persalinan + Robson', 'dr.rina', 'PUT', `/kia-obstetri/kunjungan/${kid}/persalinan`, {
    lahir_bayi_at: w(-1, '09:40'), lahir_plasenta_at: w(-1, '09:44'), akhir_kala4_at: w(-1, '11:44'), paritas: 0, riwayat_sc: 0, onset: 'SC_SEBELUM_PERSALINAN',
    induksi_metode: [], jumlah_janin: 1, presentasi: 'SUNGSANG', usia_gestasi_minggu: 38, cara_persalinan: 'SC',
    indikasi_sc: 'Letak sungsang pada primigravida aterm (indikasi janin)', sc_kategori: 4, sc_keputusan_at: w(-1, '08:20'), sc_insisi_at: w(-1, '09:30'),
    perdarahan_ml: 450, catatan: 'SC elektif sesuai rencana (SPRI). Decision-to-incision 70 menit (kategori 4).',
  }, { info: (d) => `grup Robson ${d?.robson_group ?? d?.data?.robson_group ?? sql1(`SELECT robson_group FROM kia_persalinan_ringkas WHERE kunjungan_id = ${Number(kid)}`) ?? '?'}` });

  // ---- Tutup episode kehamilan ----
  const kd = await api('bd.nurhayati', 'GET', `/kia-maternal/kehamilan/${rj.kehId}`);
  const k0 = kd.data?.kehamilan;
  if (k0 && k0.status === 'AKTIF') {
    await langkah('tutup episode kehamilan (SELESAI, persalinan SC)', 'bd.nurhayati', 'PUT', `/kia-maternal/kunjungan/${kid}/kehamilan/${rj.kehId}`, {
      gravida: k0.gravida, partus: k0.partus, abortus: k0.abortus, hidup: k0.hidup, hpht: k0.hpht, hpl: k0.hpl, hpl_dasar: k0.hpl_dasar, tb_cm: k0.tb_cm,
      bb_sebelum_hamil: k0.bb_sebelum_hamil, golongan_darah: k0.golongan_darah, rhesus: k0.rhesus, jarak_kehamilan_bulan: k0.jarak_kehamilan_bulan,
      riwayat_obstetri: k0.riwayat_obstetri ?? [], riwayat_penyakit: k0.riwayat_penyakit, kspr_item: (k0.kspr_item ?? []).filter((x) => ['SUNGSANG'].includes(x)),
      status: 'SELESAI', tanggal_selesai: tgl(-1), waktu_persalinan: w(-1, '09:40'), kunjungan_persalinan_id: kid, catatan: k0.catatan,
    }, { kritis: false });
  }

  // ---- Pascaoperasi: CPPT, diagnosis & prosedur (siap pulang satu klik), TTV, nifas KF1, resep ----
  await langkah('CPPT pascaoperasi (dr. Rina)', 'dr.rina', 'POST', `/rme/kunjungan/${kid}/cppt`, {
    waktu: w(-1, '11:00'),
    subjective: 'Post SC hari ke-0. Nyeri luka operasi skala 4, tidak pusing, kaki mulai bisa digerakkan.',
    objective: 'TD 116/72, N 88, RR 18, S 36,8 °C. Kontraksi uterus baik, TFU 2 jari bawah pusat, perdarahan pervaginam ±30 mL, luka operasi tertutup kering. Urin 100 mL/2 jam jernih.',
    assessment: 'P1A0 post SC elektif a.i. letak sungsang hari ke-0 (O32.1, Z37.0), kondisi stabil.',
    plan: 'Observasi TTV & perdarahan tiap 15 menit 1 jam pertama lalu tiap jam. Mobilisasi bertahap 6 jam. Minum bertahap. Paracetamol 3×500 mg & asam mefenamat 3×500 mg oral. Lanjut TTD. Rawat gabung & dukung ASI. Rencana pulang hari ke-2–3.',
    instruksi: 'Aff kateter 12 jam pascaoperasi. Lapor bila TD < 90/60, nadi > 110, perdarahan > 500 mL.',
  });
  for (const [kode, tipe] of [['O32.1', 'PRIMER'], ['Z37.0', 'SEKUNDER']]) {
    await langkah(`diagnosis RI ${kode}`, 'dr.rina', 'POST', `/rme/kunjungan/${kid}/diagnosa`, { icd10_kode: kode, tipe }, { terima: [409] });
  }
  await langkah('prosedur 74.1 SC transperitoneal profunda', 'dr.rina', 'POST', `/rme/kunjungan/${kid}/prosedur`, {
    icd9_kode: '74.1', waktu: w(-1, '09:30'), dokter_id: NAKES.RINA, keterangan: 'SC elektif, anestesi spinal (dr. Steven Halim, Sp.An)',
  });
  const ttvIbu = [
    ['10:45', 110, 70, 92, 20, 36.6, 2], ['12:00', 114, 72, 88, 18, 36.8, 4], ['16:00', 118, 76, 84, 18, 36.8, 3], ['22:00', 116, 74, 80, 18, 36.7, 3],
  ].map(([j, s, d, n, r, t, nyeri]) => ({ waktu: w(-1, j), sistolik: s, diastolik: d, nadi: n, respirasi: r, suhu: t, spo2: 99, kesadaran: 'ALERT', skala_nyeri: nyeri }));
  if (sudahLewat(w(0, '06:00'), 5)) ttvIbu.push({ waktu: w(0, '06:00'), sistolik: 118, diastolik: 76, nadi: 78, respirasi: 18, suhu: 36.6, spo2: 99, kesadaran: 'ALERT', skala_nyeri: 2 });
  for (const t of ttvIbu) await langkah(`TTV ibu ${t.waktu.slice(5, 16)}`, 'bd.nurhayati', 'POST', `/rme/kunjungan/${kid}/ttv`, t, { kritis: false });
  await langkah('nifas KF1 (6 jam 20 menit pascasalin)', 'bd.nurhayati', 'POST', `/kia-maternal/kunjungan/${kid}/nifas`, {
    kehamilan_id: rj.kehId, waktu: w(-1, '16:00'), waktu_persalinan: w(-1, '09:40'), pemeriksa_id: NAKES.NURHAYATI,
    td_sistolik: 118, td_diastolik: 76, nadi: 84, suhu: 36.8, tfu: '2 jari bawah pusat', involusi: 'BAIK', kontraksi: 'BAIK', lokia: 'RUBRA',
    lokia_berbau: false, perdarahan: false, laktasi: 'ASI_LANCAR', masalah_payudara: 'Kolostrum keluar, puting menonjol', tanda_bahaya: [],
    kb_konseling: true, kb_metode: 'AKDR', vit_a: true, epds_skor: 3,
    tatalaksana: 'Mobilisasi miring kiri-kanan, duduk bertahap. Rawat gabung, menyusui on demand. Vitamin A 200.000 IU kapsul I. Rencana AKDR pascasalin.',
  }, { kritis: false, info: (d) => `KF${d.nifas?.ke} · hari ${d.nifas?.hari_pascasalin}` });
  await langkah('CPPT bidan nifas', 'bd.nurhayati', 'POST', `/rme/kunjungan/${kid}/cppt`, {
    waktu: w(-1, '16:10'),
    subjective: 'Nyeri luka operasi berkurang, sudah bisa miring kiri-kanan. Bayi menyusu, kolostrum keluar.',
    objective: 'TD 118/76, N 84, S 36,8 °C. TFU 2 jari bawah pusat, kontraksi baik, lokia rubra ±20 mL, luka operasi kering.',
    assessment: 'P1A0 post SC hari ke-0, nifas KF1 normal.',
    plan: 'Lanjut mobilisasi & rawat gabung. Edukasi tanda bahaya nifas, perawatan luka, ASI eksklusif. Konseling KB pascasalin (AKDR).',
  }, { kritis: false });
  await langkah('resep pascaoperasi (depo RI)', 'dr.rina', 'POST', '/farmasi/resep', {
    kunjungan_id: kid, depo_id: UNIT.DEPO_RI, catatan: 'Pascaoperasi SC hari ke-0',
    items: [
      { barang_id: BARANG.PARASETAMOL, qty: 9, signa: '3×1 tablet 500 mg sesudah makan', rute: 'ORAL' },
      { barang_id: BARANG.ASAM_MEFENAMAT, qty: 9, signa: '3×1 tablet 500 mg sesudah makan', rute: 'ORAL' },
      { barang_id: BARANG.TTD, qty: 10, signa: '1×1 tablet malam', rute: 'ORAL' },
    ],
  }, { kritis: false, info: (d) => d.no_resep });

  const bayiPid = lahir.bayi_pasien_id;
  const bayiKid = lahir.bayi_kunjungan_id;
  if (bayiKid) gantiNoReg(bayiKid, tgl(-1), 1);
  // Catatan tanpa waktu eksplisit pada fase OK/pascaoperasi (jadwal, diagnosis, resep, tagihan) → H-1 siang.
  geser(kid, sejakOk, w(-1, '11:05'), 'OK/diagnosis/resep ≈ H-1 11:05');
  if (bayiPid) geserBaris('pasien', bayiPid, ['created_at', 'updated_at'], sejakOk, w(-1, '09:50'));
  return { kid, noSep, jid, bayiPid, bayiKid, lahirId: lahir.id, sejakOk };
}

// -----------------------------------------------------------------------------
// A3. Bayi baru lahir
// -----------------------------------------------------------------------------
async function ceritaBayi(ri) {
  judul('A3. By. Ny. GHINA ASSYIFA — BBL esensial, SHK, KN1');
  const { bayiPid: pid, bayiKid: kid, sejakOk } = ri;
  if (!pid || !kid) {
    catat(false, 'bayi/kunjungan bayi tidak terbentuk dari catatan kelahiran');
    return;
  }
  const sejak = sejakOk ?? dbNow(); // termasuk baris kunjungan bayi yang dibuat saat pencatatan kelahiran
  await langkah('pelayanan esensial BBL (IMD, vit K1, salep mata, HB0)', 'bd.wulan', 'PUT', `/kia-neonatal/bayi/${pid}/esensial`, {
    kunjungan_id: kid, imd_status: 'YA', imd_mulai: w(-1, '09:50'), imd_durasi_menit: 60,
    vitk_status: 'YA', vitk_waktu: w(-1, '10:45'), vitk_dosis_mg: 1, vitk_rute: 'IM', vitk_petugas_id: NAKES.WULAN,
    mata_status: 'YA', mata_waktu: w(-1, '10:45'), mata_obat: 'Salep mata oksitetrasiklin 1%', mata_petugas_id: NAKES.WULAN,
    hb0_status: 'YA', hb0_waktu: w(-1, '11:45'), catatan: 'IMD di OK setelah bayi stabil (kontak kulit ke dada ibu). Vit K1 1 mg IM paha kiri; HB0 paha kanan.',
  });
  await langkah('TTV bayi', 'bd.wulan', 'POST', `/rme/kunjungan/${kid}/ttv`, {
    waktu: w(-1, '10:40'), nadi: 142, respirasi: 46, suhu: 36.7, spo2: 98, berat_badan: 3.15, tinggi_badan: 49, catatan: 'Bayi bugar, menangis kuat, tonus baik',
  }, { kritis: false });
  await langkah('CPPT Sp.A (dr. Budi)', 'dr.budi', 'POST', `/rme/kunjungan/${kid}/cppt`, {
    waktu: w(-1, '10:30'),
    subjective: 'Bayi perempuan lahir SC elektif a.i. letak sungsang pukul 09.40, UK 38 minggu, ketuban jernih.',
    objective: 'BB 3.150 g, PB 49 cm, LK 34 cm, A/S 8/9. HR 142, RR 46, S 36,7 °C, SpO2 98%. Tidak tampak kelainan kongenital mayor; panggul: Ortolani/Barlow negatif.',
    assessment: 'Neonatus cukup bulan sesuai masa kehamilan, lahir SC (Z38.0). Riwayat letak sungsang → risiko DDH.',
    plan: 'Rawat gabung, ASI on demand. Vit K1 & HB0 sudah. Skrining SHK pada umur 24–48 jam, PJB kritis (oksimetri) umur ≥ 24 jam. USG panggul umur 6 minggu (riwayat sungsang).',
  }, { kritis: false });
  await langkah('diagnosis bayi Z38.0', 'dr.budi', 'POST', `/rme/kunjungan/${kid}/diagnosa`, { icd10_kode: 'Z38.0', tipe: 'PRIMER' }, { terima: [409], kritis: false });
  await langkah('KN1 (6 jam 50 menit)', 'bd.wulan', 'POST', `/kia-neonatal/bayi/${pid}/kn`, {
    kunjungan_id: kid, waktu: w(-1, '16:30'), bb_gram: 3150, pb_cm: 49, lk_cm: 34, suhu_c: 36.8, nadi: 140, napas: 46, tanda_bahaya: [], asi_eksklusif: 'YA',
    tali_pusat: 'KERING_BERSIH', ikterus_zona: 0, imunisasi_catatan: 'HB0 diberikan H-1 11:45', kie: ['asi_eksklusif', 'perawatan_tali_pusat', 'tanda_bahaya', 'kehangatan'],
    tindakan: 'TIDAK_ADA', catatan: 'Menyusu kuat, BAK (+), mekonium (+).',
  }, { kritis: false });

  // SHK: diambil pada umur ≥ 24 jam (lahir H-1 09:40 → jatuh tempo H 09:40).
  const ambil = w(0, '10:00');
  const kirim = w(0, '13:00');
  let shk;
  if (sudahLewat(ambil, 30)) {
    shk = sudahLewat(kirim, 30)
      ? { status: 'DIKIRIM', waktu_pengambilan: ambil, waktu_kirim: kirim, no_spesimen: `SHK-${tgl(0).replace(/-/g, '').slice(2)}-${pid}` }
      : { status: 'SAMPEL_DIAMBIL', waktu_pengambilan: ambil, no_spesimen: `SHK-${tgl(0).replace(/-/g, '').slice(2)}-${pid}` };
  } else {
    shk = { status: 'DIJADWALKAN', waktu_jadwal: ambil };
  }
  await langkah(`skrining SHK (${shk.status})`, 'bd.wulan', 'POST', `/kia-neonatal/bayi/${pid}/skrining`, {
    kunjungan_id: kid, jenis: ['SHK'], ...shk, lab_tujuan: 'Laboratorium rujukan SHK (jejaring Kemenkes)', catatan: 'Tetes darah tumit pada kertas saring, dikeringkan 3 jam suhu ruang.',
  }, { kritis: false });
  geser(kid, sejak, w(-1, '11:50'), 'catatan bayi tanpa waktu eksplisit');
  log(`  IHS bayi sengaja TIDAK disinkronkan (presenter: Daftarkan bayi ke SATUSEHAT via NIK ibu ${GHINA.nik}).`);
}

// -----------------------------------------------------------------------------
// B. Sonia — portal + telekonsultasi hari ini
// -----------------------------------------------------------------------------
async function ceritaSonia() {
  judul('B. Ny. SONIA HERDIANTI — akun portal & telekonsultasi HARI INI');
  const p = await pasienSonia();
  const pid = p.id;
  // Akun portal: password sementara dari RS (Super Admin) → pasien login & menggantinya.
  const st = await api('admin', 'GET', `/portal/admin/pasien/${pid}/akun`);
  if (!st.data?.punya_password || st.data?.wajib_ganti) {
    await langkah('set password sementara portal (Super Admin)', 'admin', 'POST', `/portal/admin/pasien/${pid}/akun/password`, {
      password_baru: PORTAL_PW_SEMENTARA, alasan: 'Aktivasi akun portal pasien untuk telekonsultasi (demo)',
    });
    const lg = await langkah('login portal (password sementara)', 'portal:sonia', 'POST', '/portal/login', { identitas: SONIA.nik, tanggal_lahir: SONIA.lahir, password: PORTAL_PW_SEMENTARA }, {
      info: (d) => `wajib ganti: ${d.wajib_ganti_password}`,
    });
    if (lg?.wajib_ganti_password) {
      await langkah('ganti password portal oleh pasien', 'portal:sonia', 'PUT', '/portal/akun/password', { password_baru: PORTAL_PW_SONIA });
    }
  } else catat(true, 'akun portal Sonia sudah aktif', null);
  // Login dengan password final (memastikan presenter bisa masuk).
  jar.delete('portal:sonia');
  await langkah('login portal (password final)', 'portal:sonia', 'POST', '/portal/login', { identitas: SONIA.nik, tanggal_lahir: SONIA.lahir, password: PORTAL_PW_SONIA });

  // Sesi telekonsultasi: ±40 menit dari sekarang, dibulatkan ke 5 menit.
  const sesiAda = sql(`SELECT id, no_sesi, jadwal_mulai, status FROM tele_sesi WHERE pasien_id = ${Number(pid)} AND DATE(jadwal_mulai) = '${tgl(0)}' AND status IN ('TERJADWAL','DIBUKA','BERLANGSUNG') ORDER BY id DESC LIMIT 1`)[0];
  let sesiId;
  if (sesiAda) {
    sesiId = Number(sesiAda[0]);
    catat(true, 'sesi telekonsultasi hari ini sudah ada', null, `${sesiAda[1]} ${sesiAda[2]} (${sesiAda[3]})`);
  } else {
    const mulaiMs = Math.ceil((Date.now() + 40 * 60_000) / (5 * 60_000)) * 5 * 60_000;
    const mulai = fmtWkt(jkt(mulaiMs));
    if (mulai.slice(0, 10) !== tgl(0)) log(`  ! jadwal ${mulai} melewati tengah malam — sesi jatuh besok`);
    const s = await langkah(`jadwalkan telekonsultasi ${mulai.slice(11, 16)} dr. Rina`, 'daftar.yusuf', 'POST', '/telekonsultasi/sesi', {
      pasien_id: pid, unit_id: UNIT.POLI_KEB, nakes_id: NAKES.RINA, penjamin_id: PENJAMIN.UMUM, jadwal_mulai: mulai,
      keluhan: 'Nifas hari ke-10 (persalinan normal di bidan praktik). Payudara kanan bengkak, nyeri, demam 38,2°C sejak semalam, sedang menyusui.',
    }, { info: (d) => `${d.no_sesi} ${d.jadwal_mulai}–${String(d.jadwal_selesai).slice(11, 16)}` });
    sesiId = s.id;
  }
  const info = await langkah('info telekonsultasi portal', 'portal:sonia', 'GET', '/portal/telekonsultasi/info', undefined, {
    info: (d) => `versi ${d.versi_persetujuan}, wajib lunas sebelum gabung: ${d.wajib_lunas_sebelum_gabung}`,
  });
  await langkah('persetujuan telemedis oleh pasien (portal)', 'portal:sonia', 'POST', `/portal/telekonsultasi/sesi/${sesiId}/persetujuan`, { setuju: true, versi: info.versi_persetujuan }, {
    info: (d) => `persetujuan ${d.persetujuan_at}`,
  });
  if (!info.wajib_lunas_sebelum_gabung) log('  Pembayaran: tidak ada gerbang bayar (wajib_lunas_sebelum_gabung = false); tagihan terbit saat dokter membuka ruang.');
  return { pid, sesiId };
}

// -----------------------------------------------------------------------------
// C. Salsabilla — hanya cek peserta VClaim
// -----------------------------------------------------------------------------
async function cekSalsabilla() {
  judul('C. Ny. SALSABILLA ANJANI RIZKI — cek peserta VClaim (tidak didaftarkan)');
  const ada = await cariPasien(SALSA.nik);
  catat(!ada, 'belum terdaftar sebagai pasien', null, ada ? `SUDAH ADA RM ${ada.no_rm} — hapus/abaikan` : 'siap didaftarkan live');
  await langkah('peserta VClaim via NIK', 'daftar.yusuf', 'GET', `/bpjs/peserta?nik=${SALSA.nik}`, undefined, {
    kritis: false, info: (d) => `${d.nama} · noka ${d.noKartu} · ${d.jenisPeserta} · hak ${d.hakKelas} · ${d.status} · ${d.faskes}`,
  });
  await langkah('rujukan FKTP Salsabilla', 'daftar.yusuf', 'GET', `/bpjs/rujukan?noka=0002214477001&multi=1`, undefined, {
    kritis: false, info: (d) => d.map((x) => `${x.noKunjungan} ${x.poliRujukan?.kode} ${x.diagnosa?.kode}`).join('; '),
  });
}

// -----------------------------------------------------------------------------
// Klaim E-Klaim RJ (bukti alur) & verifikasi
// -----------------------------------------------------------------------------
async function klaimRJ(kid) {
  judul('E-Klaim kunjungan RJ (ANC) — koding → grouper');
  await langkah('koding klaim RJ', 'koder.maya', 'PUT', `/klaim/${kid}/koding`, { diagnosa: [{ kode: 'O32.1', tipe: 'PRIMER' }, { kode: 'Z36', tipe: 'SEKUNDER' }], prosedur: [{ kode: '88.78' }] }, { kritis: false });
  let r = await api('koder.maya', 'POST', `/klaim/${kid}/grouping`, {});
  if (r.status >= 400) {
    log(`  (grouping langsung: ${galat(r).slice(0, 200)}) → tandai siap dulu`);
    await langkah('tandai siap klaim', 'koder.maya', 'POST', `/klaim/${kid}/siap`, {}, { kritis: false });
    r = await api('koder.maya', 'POST', `/klaim/${kid}/grouping`, {});
  }
  const d = r.data ?? {};
  catat(r.status < 300, 'grouping INA-CBG (koder.maya)', r.status, r.status < 300 ? `${d.kode_grup ?? d.cbg?.code ?? d.grouping?.cbg?.code ?? JSON.stringify(d).slice(0, 160)}` : galat(r));
}

/**
 * Baris ENCOUNTER yang GAGAL karena POST awal saat pendaftaran memakai No. registrasi hari ini yang pernah terkirim
 * pada uji sebelumnya di sandbox ("Found duplicate resource") — setelah No. registrasi diganti & fase INTI terkirim,
 * baris itu disinkronkan ulang (tidak membuat Encounter baru bila sudah ada).
 */
async function pulihkanEncounter(kid) {
  for (const [id] of sql(`SELECT id FROM satusehat_antrian WHERE kunjungan_id = ${Number(kid)} AND resource = 'ENCOUNTER' AND status = 'GAGAL'`)) {
    await langkah(`sinkron ulang ENCOUNTER kunjungan ${kid}`, 'admin', 'POST', `/satusehat/antrian/${id}/ulang`, {}, { kritis: false, info: (d) => d.status });
  }
}

async function tungguSatusehat(kids, detik = 90) {
  const daftar = kids.filter(Boolean).map(Number).join(',');
  if (!daftar) return;
  for (let i = 0; i < detik / 5; i++) {
    const n = Number(sql1(`SELECT COUNT(*) FROM satusehat_antrian WHERE kunjungan_id IN (${daftar}) AND status IN ('PENDING','PROSES') AND next_attempt_at <= NOW() + INTERVAL 1 MINUTE`));
    if (!n) return;
    await tunggu(5000);
  }
}

function laporanKunjungan(label, kid) {
  if (!kid) return;
  const k = sql(`SELECT k.id, k.no_registrasi, k.jenis, k.status, k.no_sep, DATE_FORMAT(k.waktu_daftar, '%Y-%m-%d %H:%i'), p.no_rm, p.nama
                   FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ${Number(kid)}`)[0];
  log(`\n${label}: kunjungan ${k[0]} ${k[1]} (${k[2]}) status ${k[3]} · SEP ${k[4] ?? '-'} · daftar ${k[5]} · ${k[7]} RM ${k[6]}`);
  const rows = sql(`SELECT resource, status, IFNULL(LEFT(REPLACE(last_error, '\n', ' '), 220), '') FROM satusehat_antrian WHERE kunjungan_id = ${Number(kid)} ORDER BY id`);
  if (!rows.length) log('   SATUSEHAT: (belum ada antrean)');
  for (const [res, st, err] of rows) log(`   SATUSEHAT ${res.padEnd(14)} ${st}${err ? ` — ${err}` : ''}`);
  if (rows.some(([res, st, err]) => res === 'KIA_LANJUT' && st === 'GAGAL' && /EpisodeOfCare/.test(err ?? ''))) {
    log('   ⚠ KIA_LANJUT gagal di builder EpisodeOfCare (period.start hanya tanggal; EpisodeOfCare ANC aktif dari demo sebelumnya tidak dipakai ulang)');
    log('     — bukan masalah data demo; lihat kia-maternal/satusehat-anc.js episodeOfCare() & satusehat/builders/kia-lanjut.js.');
  }
}

// -----------------------------------------------------------------------------
// MAIN
// -----------------------------------------------------------------------------
async function main() {
  log(`SIAPKAN DEMO RSIA — ${kiniWkt()} WIB · H = ${tgl(H)} · API ${BASE} · DB ${DB}`);
  const hasil = {};
  try {
    const cek = await mentah('cek', 'GET', '/satusehat/status');
    if (cek.status >= 500 || cek.status === 0) throw new GagalKritis(`backend tidak merespons (${cek.status})`);
    await siapkanMaster();

    // ---- A. Ghina ----
    const { pasien: ghina, baru } = await pasienGhina();
    hasil.ghina = ghina;
    const riAda = sql(`SELECT id FROM kunjungan WHERE pasien_id = ${Number(ghina.id)} AND jenis = 'RI' AND status <> 'BATAL' AND kunjungan_asal_id IS NULL ORDER BY id DESC LIMIT 1`)[0];
    if (riAda) {
      catat(true, 'cerita Ghina sudah pernah disiapkan — dilewati', null, `kunjungan RI ${riAda[0]} (jalankan reset-demo.sh untuk mengulang)`);
      hasil.rj = { kid: Number(sql1(`SELECT id FROM kunjungan WHERE pasien_id = ${Number(ghina.id)} AND jenis = 'RJ' ORDER BY id LIMIT 1`)) };
      hasil.ri = { kid: Number(riAda[0]) };
      const by = sql(`SELECT bayi_pasien_id, bayi_kunjungan_id FROM kia_kelahiran WHERE kunjungan_id = ${Number(riAda[0])} LIMIT 1`)[0];
      if (by) Object.assign(hasil.ri, { bayiPid: Number(by[0]), bayiKid: Number(by[1]) });
    } else {
      hasil.rj = await ceritaGhinaRJ(ghina, baru);
      await tungguSatusehat([hasil.rj.kid], 60);
      await pulihkanEncounter(hasil.rj.kid);
      await klaimRJ(hasil.rj.kid);
      hasil.ri = await ceritaGhinaRI(ghina, hasil.rj);
      await ceritaBayi(hasil.ri);
      judul('SATUSEHAT — sinkron Encounter RI ibu');
      // Catatan: Encounter in-progress tidak di-PUT ulang bila statusnya sama; periode H-1 terkirim saat pulang (fase INTI).
      await langkah('sinkron Encounter RI ibu (in-progress)', 'admin', 'POST', `/satusehat/kunjungan/${hasil.ri.kid}/kirim`, {}, {
        kritis: false, info: (d) => JSON.stringify(d).slice(0, 200),
      });
      await pulihkanEncounter(hasil.ri.kid);
    }

    // ---- B & C ----
    hasil.sonia = await ceritaSonia();
    await cekSalsabilla();
  } catch (e) {
    if (e instanceof GagalKritis) catat(false, `BERHENTI: langkah kritis gagal — ${e.message}`);
    else {
      catat(false, `BERHENTI: galat tak terduga — ${e.stack ?? e}`);
    }
    jumlahGagal = Math.max(jumlahGagal, 1);
    hasil.berhenti = true;
  }

  // ---- Ringkasan untuk presenter ----
  judul('RINGKASAN UNTUK PRESENTER');
  await tungguSatusehat([hasil.rj?.kid, hasil.ri?.kid, hasil.ri?.bayiKid], 60).catch(() => null);
  if (hasil.ghina) log(`Ny. GHINA ASSYIFA  RM ${hasil.ghina.no_rm} · NIK ${GHINA.nik} · BPJS ${GHINA.noka}`);
  laporanKunjungan('A1 RJ ANC H-7', hasil.rj?.kid);
  laporanKunjungan('A2 RI ibu (biarkan DILAYANI — pulangkan live)', hasil.ri?.kid);
  laporanKunjungan('A3 RI bayi (rawat gabung)', hasil.ri?.bayiKid);
  if (hasil.ri?.bayiPid) {
    const b = sql(`SELECT no_rm, nama, IFNULL(ihs_number, '-') FROM pasien WHERE id = ${Number(hasil.ri.bayiPid)}`)[0];
    log(`   Bayi: ${b[1]} RM ${b[0]} · IHS ${b[2]}`);
  }
  if (hasil.sonia) {
    const s = sql(`SELECT s.no_sesi, s.jadwal_mulai, s.status, IFNULL(s.persetujuan_at, '-'), p.no_rm FROM tele_sesi s JOIN pasien p ON p.id = s.pasien_id WHERE s.id = ${Number(hasil.sonia.sesiId)}`)[0];
    log(`\nNy. SONIA HERDIANTI RM ${s[4]} · portal: NIK ${SONIA.nik} + tgl lahir ${SONIA.lahir} + password ${PORTAL_PW_SONIA}`);
    log(`   Telekonsultasi ${s[0]} mulai ${s[1]} · status ${s[2]} · persetujuan ${s[3]} · dr. Rina (dr.rina / ${PW})`);
  }
  log(`\nNy. SALSABILLA ANJANI RIZKI: daftarkan live (NIK ${SALSA.nik}, BPJS 0002214477001).`);
  log(`\n${jumlahGagal ? `✗ Selesai dengan ${jumlahGagal} langkah gagal` : '✓ Selesai tanpa kegagalan'} — ${kiniWkt()} WIB`);
  process.exit(hasil.berhenti ? 1 : 0);
}

main();
