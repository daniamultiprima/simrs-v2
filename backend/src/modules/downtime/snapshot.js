/**
 * SNAPSHOT BACA-SAJA UNTUK DOWNTIME (STARKES MRMIK 13.1).
 *
 * Isi: sensus rawat inap (bed, DPJP, diagnosis, alergi, golongan darah), pasien RJ/IGD aktif,
 * obat aktif (jadwal eMAR 24 jam), jadwal operasi hari ini & besok, jadwal praktik dokter hari ini.
 *
 * KEAMANAN (data pribadi spesifik — UU PDP Ps. 4):
 *  1. Di server: JSON → gzip → AES-256-GCM dengan kunci turunan APP_KEY (domain terpisah dari
 *     brankas kredensial), nama berkas acak di UPLOAD_DIR/private/downtime. Hash SHA-256 isi asli
 *     disimpan untuk verifikasi. Rotasi otomatis menghapus berkas lewat masa simpan.
 *  2. Unduhan: hanya izin `downtime.snapshot`, wajib alasan + frasa sandi (≥ 12 karakter) yang
 *     dibuat pengunduh; tercatat di downtime_snapshot_unduh + jejak audit. Berkas yang diunduh adalah
 *     HTML mandiri berisi data TERENKRIPSI (PBKDF2-SHA256 600.000 iterasi → AES-256-GCM, Web Crypto API)
 *     yang dibuka luring di browser tanpa server; tanpa frasa sandi isinya tidak terbaca.
 *  3. HTML memakai CSP ketat (skrip hanya yang ber-hash, tanpa jaringan) dan merender data dengan
 *     textContent (bukan innerHTML) → nama pasien tidak bisa menyisipkan skrip.
 *  4. Job berkala aman: nonaktif bawaan, interval minimal 15 menit, satu proses pada satu waktu
 *     (GET_LOCK MySQL + penanda dalam proses), batas baris per bagian, galat tidak menghentikan server.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { pool, query, queryOne } from '../../db/pool.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { formatDate, formatDateTime, hariIso } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { SETTING_SCHEMAS, SETTING_PERMISSION, getSetting, invalidateSettingsCache } from '../pengaturan/pengaturan.routes.js';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const pbkdf2 = promisify(crypto.pbkdf2);

export const DIR = path.resolve(env.UPLOAD_DIR, 'private', 'downtime');
export const PBKDF2_ITERASI = 600_000; // OWASP Password Storage Cheat Sheet (PBKDF2-HMAC-SHA256)
const KUNCI_SERVER = crypto.createHash('sha256').update(`simrs-downtime-snapshot-v1|${env.APP_KEY}`).digest();

// =============================================================================
// Pengaturan grup `downtime`
// =============================================================================
export const CHECKLIST_BAWAAN = [
  'Konfirmasi layanan SIMRS, database & jaringan pulih (uji login dari 2 unit)',
  'Verifikasi integritas data: rantai audit utuh (Keamanan → Integritas)',
  'Umumkan pemulihan ke seluruh unit & hentikan pemakaian formulir kertas',
  'Input susulan pendaftaran & kunjungan dari formulir kertas',
  'Input susulan pemberian obat (eMAR), TTV, dan CPPT dengan waktu asli',
  'Input susulan order & hasil laboratorium / radiologi',
  'Input susulan tindakan & tagihan (kasir) — cocokkan dengan kuitansi manual',
  'Kirim ulang antrean integrasi tertunda (BPJS, SATUSEHAT)',
  'Arsipkan formulir kertas ke berkas rekam medis pasien',
  'Musnahkan cetakan/berkas snapshot yang tidak diperlukan lagi',
];
export const SKEMA_PENGATURAN_DOWNTIME = z.object({
  snapshot_aktif: z.boolean().default(false),
  interval_menit: z.coerce.number().int().min(15).max(1440).default(60),
  simpan_jam: z.coerce.number().int().min(1).max(336).default(48),
  sertakan_rawat_jalan: z.boolean().default(true),
  maks_baris: z.coerce.number().int().min(100).max(20000).default(3000),
  kontak_darurat_ti: z.string().trim().max(150).default(''),
  checklist_pemulihan: z.array(z.string().trim().min(3).max(200)).min(1).max(30).default(CHECKLIST_BAWAAN),
});
SETTING_SCHEMAS.downtime = SKEMA_PENGATURAN_DOWNTIME;
SETTING_PERMISSION.downtime = 'downtime.kelola';
invalidateSettingsCache();
export const pengaturanDowntime = async () => (await getSetting('downtime')) ?? SKEMA_PENGATURAN_DOWNTIME.parse({});

// =============================================================================
// Kriptografi
// =============================================================================
/** Enkripsi at-rest: iv(12) | tag(16) | data. */
export function enkripsiServer(buf, key = KUNCI_SERVER) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]);
}
export function dekripsiServer(buf, key = KUNCI_SERVER) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

/** Validasi frasa sandi unduhan. @returns {string|null} pesan galat */
export function cekFrasa(frasa, username = '') {
  const s = String(frasa ?? '');
  if (s.length < 12) return 'Frasa sandi minimal 12 karakter';
  if (s.length > 128) return 'Frasa sandi maksimal 128 karakter';
  if (/^(.)\1+$/.test(s)) return 'Frasa sandi terlalu mudah ditebak';
  if (username && s.toLowerCase().includes(String(username).toLowerCase())) return 'Frasa sandi tidak boleh memuat nama pengguna';
  return null;
}

/**
 * Enkripsi untuk berkas luring (kompatibel Web Crypto): PBKDF2-SHA256 → AES-256-GCM,
 * ciphertext = data || tag (format SubtleCrypto).
 */
export async function enkripsiFrasa(plain, frasa, iterasi = PBKDF2_ITERASI) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = await pbkdf2(Buffer.from(String(frasa).normalize('NFC'), 'utf8'), salt, iterasi, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
  return { v: 1, kdf: 'PBKDF2-SHA256', iter: iterasi, salt: salt.toString('base64'), iv: iv.toString('base64'), ct: ct.toString('base64') };
}
export async function dekripsiFrasa(paket, frasa) {
  const key = await pbkdf2(Buffer.from(String(frasa).normalize('NFC'), 'utf8'), Buffer.from(paket.salt, 'base64'), paket.iter, 32, 'sha256');
  const ct = Buffer.from(paket.ct, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(paket.iv, 'base64'));
  d.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
}

// =============================================================================
// Pengumpulan data (baca saja)
// =============================================================================
export async function kumpulkanData({ sertakanRawatJalan = true, maks = 3000, now = new Date() } = {}) {
  const hariIni = formatDate(now);
  const besok = formatDate(new Date(now.getTime() + 86_400_000));
  const dokter = NAMA_NAKES_SQL('n');
  const [rs, rawatInap, rawatJalan, obat, operasi, jadwal] = await Promise.all([
    getSetting('rumah_sakit'),
    query(
      `SELECT k.id AS kunjungan_id, k.no_registrasi, p.no_rm, p.nama, p.jenis_kelamin, DATE_FORMAT(p.tanggal_lahir, '%Y-%m-%d') AS tanggal_lahir,
              p.alergi, p.golongan_darah, p.rhesus, p.is_rahasia, COALESCE(ub.nama, u.nama) AS ruang, km.nama AS kamar, tt.kode AS bed,
              ${dokter} AS dpjp, pj.nama AS penjamin, k.waktu_daftar AS masuk,
              (SELECT CONCAT(d.icd10_kode, ' ', COALESCE(i.nama, '')) FROM diagnosa d LEFT JOIN icd10 i ON i.kode = d.icd10_kode
                WHERE d.kunjungan_id = k.id ORDER BY d.tipe = 'PRIMER' DESC, d.id DESC LIMIT 1) AS diagnosis
         FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id
         LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id LEFT JOIN kamar km ON km.id = tt.kamar_id LEFT JOIN unit ub ON ub.id = km.unit_id
         LEFT JOIN nakes n ON n.id = k.dokter_id LEFT JOIN penjamin pj ON pj.id = k.penjamin_id
        WHERE k.jenis = 'RI' AND k.status NOT IN ('SELESAI','BATAL')
        ORDER BY ruang, km.nama, tt.kode LIMIT ?`,
      [maks],
    ),
    sertakanRawatJalan
      ? query(
          `SELECT k.id AS kunjungan_id, k.no_registrasi, k.jenis, k.status, p.no_rm, p.nama, p.jenis_kelamin, DATE_FORMAT(p.tanggal_lahir, '%Y-%m-%d') AS tanggal_lahir,
                  p.alergi, u.nama AS unit, ${dokter} AS dokter, k.waktu_daftar,
                  (SELECT t.level FROM triase t WHERE t.kunjungan_id = k.id ORDER BY t.id DESC LIMIT 1) AS triase
             FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id LEFT JOIN nakes n ON n.id = k.dokter_id
            WHERE k.jenis IN ('RJ','IGD') AND k.status IN ('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI') AND k.waktu_daftar >= ? - INTERVAL 1 DAY
            ORDER BY k.jenis DESC, u.nama, k.waktu_daftar LIMIT ?`,
          [hariIni, maks],
        )
      : [],
    query(
      `SELECT e.kunjungan_id, e.nama_obat, e.dosis, e.rute, e.signa, MAX(e.is_high_alert) AS high_alert, MAX(e.is_prn) AS prn,
              MIN(CASE WHEN e.status = 'DIJADWALKAN' THEN e.waktu_jadwal END) AS jadwal_berikut,
              MAX(CASE WHEN e.status = 'DIBERIKAN' THEN e.waktu_beri END) AS terakhir_diberikan
         FROM emar e JOIN kunjungan k ON k.id = e.kunjungan_id
        WHERE k.jenis = 'RI' AND k.status NOT IN ('SELESAI','BATAL') AND e.status <> 'DIHENTIKAN'
          AND (e.waktu_jadwal BETWEEN ? - INTERVAL 1 DAY AND ? + INTERVAL 1 DAY OR e.waktu_beri >= ? - INTERVAL 1 DAY)
        GROUP BY e.kunjungan_id, e.nama_obat, e.dosis, e.rute, e.signa
        ORDER BY e.kunjungan_id, e.nama_obat LIMIT ?`,
      [formatDateTime(now), formatDateTime(now), formatDateTime(now), maks * 5],
    ),
    query(
      `SELECT DATE_FORMAT(o.tanggal_operasi, '%Y-%m-%d') AS tanggal, o.jam_mulai, o.jenis_tindakan, o.prioritas, o.status, p.no_rm, p.nama, ru.nama AS ruang_ok,
              ${NAMA_NAKES_SQL('op')} AS operator, ${NAMA_NAKES_SQL('an')} AS anestesi
         FROM jadwal_operasi o JOIN pasien p ON p.id = o.pasien_id LEFT JOIN unit ru ON ru.id = o.ruang_ok
         LEFT JOIN nakes op ON op.id = o.dokter_operator_id LEFT JOIN nakes an ON an.id = o.dokter_anestesi_id
        WHERE o.tanggal_operasi IN (?, ?) AND o.status NOT IN ('BATAL','SELESAI')
        ORDER BY o.tanggal_operasi, o.jam_mulai LIMIT ?`,
      [hariIni, besok, maks],
    ),
    query(
      `SELECT ${dokter} AS dokter, u.nama AS unit, TIME_FORMAT(j.jam_mulai, '%H:%i') AS jam_mulai, TIME_FORMAT(j.jam_selesai, '%H:%i') AS jam_selesai
         FROM jadwal_dokter j JOIN nakes n ON n.id = j.nakes_id JOIN unit u ON u.id = j.unit_id
        WHERE j.aktif = 1 AND j.hari = ? ORDER BY u.nama, j.jam_mulai LIMIT ?`,
      [hariIso(now), maks],
    ),
  ]);
  // Obat dikelompokkan per kunjungan rawat inap (ditampilkan di bawah baris pasien).
  const obatPer = new Map();
  for (const o of obat) {
    const k = Number(o.kunjungan_id);
    if (!obatPer.has(k)) obatPer.set(k, []);
    obatPer.get(k).push({ nama_obat: o.nama_obat, dosis: o.dosis, rute: o.rute, signa: o.signa, high_alert: Number(o.high_alert), prn: Number(o.prn), jadwal_berikut: o.jadwal_berikut, terakhir_diberikan: o.terakhir_diberikan });
  }
  return {
    versi: 1,
    rumah_sakit: rs?.nama ?? '',
    dibuat_at: formatDateTime(now),
    rawat_inap: rawatInap.map((r) => ({ ...r, is_rahasia: Number(r.is_rahasia), obat: obatPer.get(Number(r.kunjungan_id)) ?? [] })),
    rawat_jalan: rawatJalan,
    operasi,
    jadwal_dokter: jadwal,
  };
}

export const ringkasData = (d) => ({ rawat_inap: d.rawat_inap.length, rawat_jalan: d.rawat_jalan.length, obat: d.rawat_inap.reduce((n, r) => n + r.obat.length, 0), operasi: d.operasi.length, jadwal_dokter: d.jadwal_dokter.length });

// =============================================================================
// Pembuatan, pembacaan, rotasi
// =============================================================================
let sedangBerjalan = false;

/** Buat satu snapshot (dengan kunci global). @returns {Promise<object|null>} null bila proses lain sedang membuat */
export async function buatSnapshot({ sumber = 'MANUAL', penggunaId = null } = {}) {
  if (sedangBerjalan) return null;
  sedangBerjalan = true;
  const conn = await pool.getConnection();
  try {
    const [[{ dapat }]] = await conn.query("SELECT GET_LOCK('simrs_downtime_snapshot', 0) AS dapat");
    if (!dapat) return null;
    try {
      const mulai = Date.now();
      const cfg = await pengaturanDowntime();
      const data = await kumpulkanData({ sertakanRawatJalan: cfg.sertakan_rawat_jalan, maks: cfg.maks_baris });
      const json = Buffer.from(JSON.stringify(data), 'utf8');
      const sha = crypto.createHash('sha256').update(json).digest('hex');
      const isi = enkripsiServer(await gzip(json));
      await fs.mkdir(DIR, { recursive: true });
      const nama = `${crypto.randomBytes(16).toString('hex')}.bin`;
      await fs.writeFile(path.join(DIR, nama), isi, { flag: 'wx', mode: 0o600 });
      const r = await query(
        'INSERT INTO downtime_snapshot (sumber, berkas, ukuran, sha256, ringkasan, durasi_ms, dibuat_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [sumber, nama, isi.length, sha, JSON.stringify(ringkasData(data)), Date.now() - mulai, penggunaId, data.dibuat_at],
      );
      await rotasi(cfg.simpan_jam).catch((e) => console.error('[downtime] rotasi snapshot gagal:', e.message));
      return queryOne('SELECT id, sumber, ukuran, sha256, ringkasan, durasi_ms, created_at FROM downtime_snapshot WHERE id = ?', [r.insertId]);
    } finally {
      await conn.query("SELECT RELEASE_LOCK('simrs_downtime_snapshot')");
    }
  } finally {
    conn.release();
    sedangBerjalan = false;
  }
}

/** Baca & dekripsi snapshot dari disk; verifikasi hash. */
export async function bacaSnapshot(row) {
  const full = path.resolve(DIR, row.berkas);
  if (!full.startsWith(DIR + path.sep)) throw new Error('Path snapshot tidak valid');
  const json = await gunzip(dekripsiServer(await fs.readFile(full)));
  if (crypto.createHash('sha256').update(json).digest('hex') !== row.sha256) throw new Error('Isi snapshot tidak cocok dengan sidiknya');
  return JSON.parse(json.toString('utf8'));
}

/** Hapus berkas lebih lama dari masa simpan (snapshot terbaru selalu dipertahankan). */
export async function rotasi(simpanJam) {
  const lama = await query(
    `SELECT id, berkas FROM downtime_snapshot
      WHERE dihapus_at IS NULL AND created_at < NOW() - INTERVAL ? HOUR
        AND id <> (SELECT m.id FROM (SELECT MAX(id) AS id FROM downtime_snapshot WHERE dihapus_at IS NULL) m)`,
    [simpanJam],
  );
  for (const s of lama) {
    await fs.rm(path.join(DIR, path.basename(s.berkas)), { force: true });
    await query('UPDATE downtime_snapshot SET dihapus_at = NOW() WHERE id = ?', [s.id]);
  }
  return lama.length;
}

/** Perlu snapshot baru? (fungsi murni) */
export function perluSnapshot(cfg, terakhirAt, now = new Date()) {
  if (!cfg.snapshot_aktif) return false;
  if (!terakhirAt) return true;
  const t = new Date(String(terakhirAt).replace(' ', 'T')).getTime();
  return Number.isNaN(t) || now.getTime() - t >= cfg.interval_menit * 60_000;
}

let timer = null;
/** Penjadwal: periksa tiap menit, buat snapshot bila waktunya. */
export function mulaiJobSnapshot(intervalMs = 60_000) {
  if (timer) return;
  const periksa = async () => {
    const cfg = await pengaturanDowntime();
    if (!cfg.snapshot_aktif) return;
    const t = await queryOne('SELECT MAX(created_at) AS t FROM downtime_snapshot');
    if (perluSnapshot(cfg, t?.t)) await buatSnapshot({ sumber: 'TERJADWAL' });
  };
  // Ber-kunci lintas instans (core/pekerja.js, N2-32): pemeriksaan "perlu snapshot?" + pembuatan
  // berada di bawah satu kunci → dua instans tidak membuat snapshot ganda. Galat dicatat pekerja.
  timer = jadwalkanPekerja('downtime-snapshot', intervalMs, periksa);
}

// =============================================================================
// Berkas HTML luring (dibuka tanpa server)
// =============================================================================
const SKRIP_LURING = `(function(){
var d=JSON.parse(document.getElementById('paket').textContent);var $=function(i){return document.getElementById(i)};
function b64(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u}
function el(t,txt,cls){var e=document.createElement(t);if(txt!=null)e.textContent=String(txt);if(cls)e.className=cls;return e}
function tabel(judul,kolom,baris,isi){var s=el('section');s.appendChild(el('h2',judul+' ('+baris.length+')'));if(!baris.length){s.appendChild(el('p','Tidak ada data.','kosong'));return s}
var t=el('table'),h=el('tr');kolom.forEach(function(k){h.appendChild(el('th',k))});var th=el('thead');th.appendChild(h);t.appendChild(th);var tb=el('tbody');
baris.forEach(function(r){isi(r).forEach(function(row){tb.appendChild(row)})});t.appendChild(tb);s.appendChild(t);return s}
function tr(sel,cls){var r=el('tr',null,cls);sel.forEach(function(v){r.appendChild(el('td',v==null||v===''?'-':v))});return r}
function render(x){var m=$('isi');m.textContent='';var info=el('p','Snapshot dibuat '+x.dibuat_at+' \\u2022 '+x.rumah_sakit+' \\u2022 data BACA-SAJA, bisa sudah berubah. Verifikasi identitas pasien (2 identitas) sebelum tindakan.','info');m.appendChild(info);
m.appendChild(tabel('Sensus Rawat Inap',['Ruang / Bed','No. RM','Nama','JK / Tgl lahir','Alergi','Gol. darah','Diagnosis','DPJP','Penjamin','Masuk'],x.rawat_inap,function(r){var o=[tr([(r.ruang||'')+' '+(r.kamar||'')+' / '+(r.bed||''),r.no_rm,r.nama+(r.is_rahasia?' [RAHASIA]':''),r.jenis_kelamin+' / '+r.tanggal_lahir,r.alergi||'Tidak ada data',(r.golongan_darah||'')+(r.rhesus||''),r.diagnosis,r.dpjp,r.penjamin,r.masuk],r.alergi?'alergi':'')];
r.obat.forEach(function(b){o.push(tr(['','','\\u21B3 Obat: '+b.nama_obat+(b.high_alert?' [HIGH ALERT]':'')+(b.prn?' [PRN]':''),b.dosis,b.rute,b.signa,'Berikut: '+(b.jadwal_berikut||'-'),'Terakhir: '+(b.terakhir_diberikan||'-'),'',''],'obat'))});return o}));
m.appendChild(tabel('Pasien Rawat Jalan / IGD Aktif',['Unit','No. Reg','No. RM','Nama','JK / Tgl lahir','Alergi','Dokter','Status','Triase','Daftar'],x.rawat_jalan,function(r){return[tr([r.unit,r.no_registrasi,r.no_rm,r.nama,r.jenis_kelamin+' / '+r.tanggal_lahir,r.alergi,r.dokter,r.status,r.triase,r.waktu_daftar])]}));
m.appendChild(tabel('Jadwal Operasi (hari ini & besok)',['Tanggal','Jam','Ruang OK','No. RM','Nama','Tindakan','Operator','Anestesi','Prioritas','Status'],x.operasi,function(r){return[tr([r.tanggal,r.jam_mulai,r.ruang_ok,r.no_rm,r.nama,r.jenis_tindakan,r.operator,r.anestesi,r.prioritas,r.status])]}));
m.appendChild(tabel('Jadwal Praktik Dokter Hari Ini',['Unit','Dokter','Mulai','Selesai'],x.jadwal_dokter,function(r){return[tr([r.unit,r.dokter,r.jam_mulai,r.jam_selesai])]}));
$('kunci').hidden=true;$('cetak').hidden=false}
$('form').addEventListener('submit',function(ev){ev.preventDefault();var f=$('frasa').value;$('galat').textContent='Membuka... (beberapa detik)';
if(!window.crypto||!crypto.subtle){$('galat').textContent='Browser tidak mendukung Web Crypto. Gunakan Chrome/Edge/Firefox terbaru.';return}
crypto.subtle.importKey('raw',new TextEncoder().encode(f.normalize('NFC')),'PBKDF2',false,['deriveKey']).then(function(k){return crypto.subtle.deriveKey({name:'PBKDF2',salt:b64(d.salt),iterations:d.iter,hash:'SHA-256'},k,{name:'AES-GCM',length:256},false,['decrypt'])})
.then(function(key){return crypto.subtle.decrypt({name:'AES-GCM',iv:b64(d.iv)},key,b64(d.ct))}).then(function(buf){$('frasa').value='';$('galat').textContent='';render(JSON.parse(new TextDecoder().decode(buf)))})
.catch(function(){$('galat').textContent='Frasa sandi salah atau berkas rusak.'})});
$('cetak').addEventListener('click',function(){window.print()});})();`;
const HASH_SKRIP = crypto.createHash('sha256').update(SKRIP_LURING, 'utf8').digest('base64');

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Bangun HTML mandiri berisi paket terenkripsi. */
export function htmlLuring(paket, { judul, diunduhOleh, diunduhAt }) {
  const json = JSON.stringify(paket).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${HASH_SKRIP}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<title>${escHtml(judul)}</title>
<style>body{font:13px/1.4 Arial,sans-serif;margin:16px;color:#111}h1{font-size:18px;margin:0 0 4px}h2{font-size:15px;margin:18px 0 6px;border-bottom:2px solid #0e7c86}
table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #999;padding:3px 5px;text-align:left;vertical-align:top}th{background:#eef}
tr.alergi td:nth-child(5){background:#ffe4e4;font-weight:bold}tr.obat td{background:#f7f7f7;font-size:11px}.peringatan{background:#fff3cd;border:1px solid #e0b100;padding:8px;margin:8px 0}
.info{color:#444}.kosong{color:#777}#galat{color:#b00020;margin-top:6px}input{font-size:14px;padding:6px;width:280px}button{font-size:14px;padding:6px 12px}
@media print{#kunci,#cetak{display:none}.peringatan{border-color:#000}body{margin:0}h2{break-after:avoid}tr{break-inside:avoid}}</style></head>
<body><h1>${escHtml(judul)}</h1>
<div class="peringatan"><b>RAHASIA — DATA PRIBADI SPESIFIK (UU 27/2022).</b> Hanya untuk kesinambungan pelayanan saat SIMRS tidak tersedia. Diunduh oleh ${escHtml(diunduhOleh)} pada ${escHtml(diunduhAt)}. Jangan disalin/dikirim; musnahkan berkas & cetakan setelah sistem pulih.</div>
<div id="kunci"><form id="form"><label>Frasa sandi: <input id="frasa" type="password" autocomplete="off" required minlength="12"></label> <button type="submit">Buka</button></form><div id="galat"></div></div>
<button id="cetak" hidden>Cetak</button><main id="isi"></main>
<script type="application/json" id="paket">${json}</script>
<script>${SKRIP_LURING}</script></body></html>`;
}
