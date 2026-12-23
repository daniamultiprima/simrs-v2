/**
 * NOTIFIKASI PUSH APLIKASI PETUGAS (N2-30).
 *
 * Konfigurasi: integrasi WEB_PUSH (Konsol Super Admin → Integrasi) — NONAKTIF bawaan. Kunci privat VAPID
 * disimpan terenkripsi di brankas integrasi & tidak pernah dikirim ke peramban; peramban hanya menerima
 * kunci publik (GET /aplikasi-petugas/push/kunci). Pasangan kunci bisa dibangkitkan dari endpoint admin
 * POST /aplikasi-petugas/push/vapid (izin sistem.integrasi).
 *
 * Langganan: per perangkat (endpoint unik) & per pengguna, terikat keluarga sesi login. Langganan DIHAPUS bila:
 * logout / sesi dicabut / sesi kedaluwarsa, password diganti (token_versi), akun nonaktif, kunci VAPID
 * dirotasi, layanan push membalas 404/410, atau gagal ≥ 20 kali beruntun. Frontend juga mencabut
 * langganan peramban sebelum logout.
 *
 * Pemicu (pekerja berkala ber-kunci `web-push`, tiap 20 detik — TANPA mengubah modul sumber; membaca
 * tabelnya & mencatat pengiriman di `push_kirim` agar satu peristiwa hanya dikirim sekali per pengguna):
 *   KRITIS_LAB : hasil lab bernilai kritis (flag HH/LL) baru/berubah ≤ 2 jam → DPJP, dokter pengirim,
 *                petugas yang menandai pasien di "Pasien saya".
 *   KONSUL     : konsul baru berstatus DIMINTA ≤ 2 jam → dokter tujuan; bila ke unit → dokter (izin
 *                konsul.jawab) yang unit kerjanya (pengguna.unit_ids) memuat unit tujuan.
 *   CPPT       : ringkasan harian (sekali/hari, mulai 07.00) jumlah CPPT > 6 jam belum diverifikasi →
 *                DPJP / dokter pemberi instruksi TBaK (izin rme.verifikasi).
 *   TTE        : dokumen TTE MENUNGGU ≤ 24 jam → penandatangan yang diminta.
 *   RRT        : aktivasi RRT/Code Blue berstatus AKTIF ≤ 30 menit → anggota tim (izin rrt.respon) & DPJP.
 * Isi notifikasi MINIMAL (UU 27/2022 PDP): tanpa nama, No. RM, diagnosis, atau nilai hasil — hanya jenis
 * peristiwa, jumlah, unit/lokasi (RRT), dan tautan halaman SIMRS (yang tetap menuntut login & izin).
 */
import crypto from 'node:crypto';
import { query, queryOne } from '../../db/pool.js';
import { INTEGRASI_DEF, getIntegrasi, invalidateIntegrasi, logIntegrasi, registerTester } from '../../core/integrasi.js';
import { decryptSecret, encryptSecret } from '../../core/vault.js';
import { assertUrlAman } from '../../core/url-guard.js';
import { AppError, Conflict, ValidationError } from '../../core/errors.js';
import { effectivePermissions } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { formatDate } from '../../utils/date.js';
import * as WP from './webpush.js';

export const KODE = 'WEB_PUSH';

// ---- Registrasi integrasi (Konsol Super Admin → Integrasi) ----------------------------------
INTEGRASI_DEF[KODE] = {
  nama: 'Notifikasi Push Aplikasi Petugas (Web Push / VAPID)',
  deskripsi:
    'Notifikasi ke HP/PC petugas yang memasang aplikasi (PWA): nilai kritis lab, konsul masuk, verifikasi CPPT, dokumen TTE, aktivasi RRT. Standar Web Push (RFC 8030/8291/8292) lewat layanan push peramban (FCM, Mozilla, Apple, WNS). Isi tanpa data pasien. Kunci VAPID bisa dibangkitkan dari halaman "Pasien saya → Notifikasi" (Super Admin).',
  kategori: 'NOTIFIKASI',
  fields: [
    { key: 'subject', label: 'Kontak VAPID (mailto:alamat@rs.id atau https://situs-rs)', type: 'text', placeholder: 'mailto:it@rs-anda.id' },
    { key: 'public_key', label: 'Kunci publik VAPID (base64url, 65 byte)', type: 'text' },
    { key: 'ttl_detik', label: 'Masa simpan pesan di layanan push (detik, bawaan 3600)', type: 'number', placeholder: '3600' },
    { key: 'host_tambahan', label: 'Host layanan push tambahan yang diizinkan (mode PROD; pisahkan koma)', type: 'text', placeholder: 'push.vendor-lain.com' },
    { key: 'private_key', label: 'Kunci privat VAPID (base64url, 32 byte)', type: 'password', rahasia: true },
  ],
};

/** Layanan push resmi peramban utama (mode PROD hanya mengizinkan host ini + host_tambahan). */
export const HOST_PUSH_RESMI = ['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com', 'push.services.mozilla.com', 'web.push.apple.com', 'notify.windows.com'];

export const JENIS = {
  KRITIS_LAB: 'Nilai kritis laboratorium',
  KONSUL: 'Konsultasi masuk',
  CPPT: 'Verifikasi CPPT tertunda',
  TTE: 'Dokumen menunggu tanda tangan elektronik',
  RRT: 'Aktivasi RRT / Code Blue',
};

const MAKS_LANGGANAN_PER_PENGGUNA = 10;
const MAKS_GAGAL_BERUNTUN = 20;
const MAKS_PESAN_PER_PUTARAN = 300;

// =============================================================================
// KONFIGURASI
// =============================================================================
const subjekValid = (s) => /^mailto:[^\s@]+@[^\s@]+$/i.test(s) || /^https:\/\/[^\s]+$/i.test(s);

/**
 * Konfigurasi push yang siap pakai.
 * @param {{ wajib?: boolean }} [o] wajib=true → lempar 503 INTEGRASI_NONAKTIF bila belum siap
 * @returns {Promise<null | { mode:'DEV'|'PROD', publicKey:string, privateKey:string, subject:string, ttl:number, hostTambahan:string[] }>}
 */
export async function konfigPush({ wajib = true } = {}) {
  const cfg = await getIntegrasi(KODE);
  const publicKey = String(cfg.konfigurasi?.public_key ?? '').trim();
  const privateKey = String(cfg.rahasia?.private_key ?? '').trim();
  const subject = String(cfg.konfigurasi?.subject ?? '').trim();
  let alasan = null;
  if (!cfg.aktif) alasan = `${INTEGRASI_DEF[KODE].nama} belum diaktifkan. Super Admin dapat mengaktifkannya di Konsol Sistem → Integrasi.`;
  else if (!publicKey || !privateKey) alasan = 'Kunci VAPID notifikasi push belum dibangkitkan/diisi (Konsol Sistem → Integrasi → Web Push).';
  else if (!WP.kunciVapidValid(publicKey, privateKey)) alasan = 'Kunci publik & privat VAPID tidak cocok. Bangkitkan ulang pasangan kunci.';
  else if (!subjekValid(subject)) alasan = 'Kontak VAPID wajib diisi (mailto:alamat@rs.id atau https://…).';
  if (alasan) {
    if (wajib) throw new AppError(503, 'INTEGRASI_NONAKTIF', alasan);
    return null;
  }
  const ttl = Number(cfg.konfigurasi?.ttl_detik);
  return {
    mode: cfg.mode === 'PROD' ? 'PROD' : 'DEV',
    publicKey,
    privateKey,
    subject,
    ttl: Number.isFinite(ttl) && ttl >= 0 ? Math.min(Math.round(ttl), 28 * 24 * 3600) : 3600,
    hostTambahan: String(cfg.konfigurasi?.host_tambahan ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter((h) => /^[a-z0-9.-]{3,253}$/.test(h)),
  };
}

registerTester(KODE, async () => {
  try {
    const c = await konfigPush();
    const n = await queryOne('SELECT COUNT(*) AS n FROM push_langganan WHERE vapid_kunci = ?', [c.publicKey]);
    return { ok: true, pesan: `Kunci VAPID valid (${c.mode}). ${Number(n.n)} perangkat berlangganan.` };
  } catch (err) {
    return { ok: false, pesan: err.message };
  }
});

/** Host endpoint diizinkan? (mode PROD: hanya layanan push resmi + host tambahan) */
export function hostPushDiizinkan(host, cfg) {
  const h = String(host ?? '').toLowerCase();
  return [...HOST_PUSH_RESMI, ...(cfg.hostTambahan ?? [])].some((x) => h === x || h.endsWith(`.${x}`));
}

/**
 * Validasi endpoint langganan (anti SSRF): PROD wajib https + host layanan push resmi; DEV boleh
 * http/alamat lokal (server tiruan). Alamat metadata/terlarang SELALU ditolak (core/url-guard).
 */
export async function validasiEndpoint(endpoint, cfg) {
  let u;
  try {
    u = new URL(String(endpoint));
  } catch {
    throw ValidationError({ endpoint: 'Endpoint langganan tidak valid' });
  }
  if (String(endpoint).length > 1000) throw ValidationError({ endpoint: 'Endpoint langganan terlalu panjang' });
  if (cfg.mode === 'PROD') {
    if (u.protocol !== 'https:') throw ValidationError({ endpoint: 'Endpoint layanan push wajib https://' });
    if (!hostPushDiizinkan(u.hostname, cfg)) throw ValidationError({ endpoint: `Layanan push "${u.hostname}" tidak dikenal. Super Admin dapat menambahkannya di host tambahan integrasi Web Push.` });
  }
  await assertUrlAman(u.href, { label: 'Endpoint layanan push', mode: cfg.mode, izinkanPrivat: cfg.mode === 'DEV' });
  return u;
}

// =============================================================================
// LANGGANAN
// =============================================================================
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** Label perangkat dari user-agent (tanpa versi/ID perangkat). */
export function labelPerangkat(ua) {
  const s = String(ua ?? '');
  const os = /Android/i.test(s) ? 'Android' : /iPhone|iPad|iPod/i.test(s) ? 'iOS' : /Windows/i.test(s) ? 'Windows' : /Mac OS X|Macintosh/i.test(s) ? 'macOS' : /Linux/i.test(s) ? 'Linux' : 'Perangkat';
  const br = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /SamsungBrowser/.test(s) ? 'Samsung Internet' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Peramban';
  return `${br} · ${os}`;
}

/**
 * Simpan / perbarui langganan perangkat untuk pengguna yang login.
 * @param {object} user req.user
 * @param {number|null} keluarga req.sessionFamily
 * @param {{ endpoint:string, keys:{p256dh:string, auth:string}, vapid_kunci:string }} b
 * @param {string} [ua]
 */
export async function simpanLangganan(user, keluarga, b, ua) {
  const cfg = await konfigPush();
  if (!keluarga) throw Conflict('Sesi login ini tidak mendukung notifikasi perangkat. Silakan keluar lalu login ulang.');
  if (b.vapid_kunci !== cfg.publicKey) throw Conflict('Kunci server notifikasi sudah berubah. Muat ulang halaman lalu aktifkan kembali.');
  if (!WP.p256dhValid(b.keys.p256dh)) throw ValidationError({ 'keys.p256dh': 'Kunci p256dh tidak valid' });
  if (Buffer.from(b.keys.auth, 'base64url').length !== 16) throw ValidationError({ 'keys.auth': 'Auth secret harus 16 byte' });
  const u = await validasiEndpoint(b.endpoint, cfg);
  const hash = sha256(u.href);
  const perangkat = labelPerangkat(ua);
  // Endpoint yang sama dipakai akun lain (perangkat bersama, login berganti) → dialihkan ke pengguna sekarang.
  await query(
    `INSERT INTO push_langganan (pengguna_id, keluarga, token_versi, endpoint, endpoint_hash, p256dh, auth, vapid_kunci, perangkat)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE pengguna_id = VALUES(pengguna_id), keluarga = VALUES(keluarga), token_versi = VALUES(token_versi),
       p256dh = VALUES(p256dh), auth = VALUES(auth), vapid_kunci = VALUES(vapid_kunci), perangkat = VALUES(perangkat), gagal_beruntun = 0`,
    [user.id, keluarga, user.tokenVersi ?? 0, u.href, hash, b.keys.p256dh, b.keys.auth, cfg.publicKey, perangkat],
  );
  // Batasi jumlah perangkat per akun: yang paling lama tidak diperbarui dihapus.
  const semua = await query('SELECT id FROM push_langganan WHERE pengguna_id = ? ORDER BY updated_at DESC, id DESC', [user.id]);
  const lebih = semua.slice(MAKS_LANGGANAN_PER_PENGGUNA).map((r) => r.id);
  if (lebih.length) await query('DELETE FROM push_langganan WHERE id IN (?)', [lebih]);
  const row = await queryOne('SELECT id, perangkat, created_at FROM push_langganan WHERE endpoint_hash = ?', [hash]);
  return { id: row.id, perangkat: row.perangkat, created_at: row.created_at };
}

/** Cabut langganan perangkat ini (berdasarkan endpoint) milik pengguna. */
export async function cabutLanggananEndpoint(userId, endpoint) {
  let href;
  try {
    href = new URL(String(endpoint)).href;
  } catch {
    throw ValidationError({ endpoint: 'Endpoint langganan tidak valid' });
  }
  const r = await query('DELETE FROM push_langganan WHERE endpoint_hash = ? AND pengguna_id = ?', [sha256(href), userId]);
  return r.affectedRows;
}

/** Cabut langganan berdasarkan id (hanya milik sendiri). */
export async function cabutLanggananId(userId, id) {
  const r = await query('DELETE FROM push_langganan WHERE id = ? AND pengguna_id = ?', [id, userId]);
  return r.affectedRows;
}

/** Perangkat yang berlangganan milik pengguna (endpoint TIDAK dikirim — hanya host layanan). */
export async function daftarLangganan(userId) {
  const rows = await query(
    'SELECT id, endpoint, perangkat, created_at, updated_at, terakhir_kirim_at, terakhir_status, gagal_beruntun FROM push_langganan WHERE pengguna_id = ? ORDER BY updated_at DESC',
    [userId],
  );
  return rows.map(({ endpoint, ...r }) => {
    let layanan = null;
    try {
      layanan = new URL(endpoint).hostname;
    } catch {
      layanan = null;
    }
    return { ...r, layanan, endpoint_hash: sha256(endpoint) };
  });
}

/**
 * Hapus langganan yang tidak berlaku lagi: sesi logout/dicabut/kedaluwarsa, password diganti,
 * akun nonaktif/terhapus, kunci VAPID berganti, atau gagal beruntun.
 * @param {string|null} kunciAktif kunci publik VAPID saat ini (null = hapus semua yang tidak cocok tidak dilakukan)
 */
export async function bersihkanLangganan(kunciAktif) {
  const r = await query(
    `DELETE pl FROM push_langganan pl JOIN pengguna u ON u.id = pl.pengguna_id
      WHERE u.aktif = 0 OR u.deleted_at IS NOT NULL OR u.token_versi <> pl.token_versi
         OR pl.gagal_beruntun >= ?
         ${kunciAktif ? 'OR pl.vapid_kunci <> ?' : ''}
         OR (pl.keluarga IS NOT NULL AND NOT EXISTS (
               SELECT 1 FROM sesi s WHERE s.keluarga = pl.keluarga AND s.revoked_alasan IS NULL AND s.expired_at > NOW()))`,
    kunciAktif ? [MAKS_GAGAL_BERUNTUN, kunciAktif] : [MAKS_GAGAL_BERUNTUN],
  );
  return r.affectedRows;
}

// =============================================================================
// PREFERENSI
// =============================================================================
export async function getPreferensi(user) {
  const row = await queryOne('SELECT nonaktif FROM push_preferensi WHERE pengguna_id = ?', [user.id]);
  const nonaktif = Array.isArray(row?.nonaktif) ? row.nonaktif.filter((j) => JENIS[j]) : [];
  return {
    jenis: Object.entries(JENIS).map(([kode, label]) => ({
      kode,
      label,
      aktif: !nonaktif.includes(kode),
      // Anggota tim RRT tidak boleh mematikan alarm aktivasi RRT/Code Blue.
      wajib: kode === 'RRT' && hasPermission(user.izin, 'rrt.respon'),
    })),
  };
}

export async function setPreferensi(user, nonaktif) {
  const daftar = [...new Set(nonaktif)];
  const asing = daftar.filter((j) => !JENIS[j]);
  if (asing.length) throw ValidationError({ nonaktif: `Jenis notifikasi tidak dikenal: ${asing.join(', ')}` });
  if (daftar.includes('RRT') && hasPermission(user.izin, 'rrt.respon')) {
    throw ValidationError({ nonaktif: 'Anggota tim RRT tidak dapat mematikan notifikasi aktivasi RRT / Code Blue' });
  }
  await query('INSERT INTO push_preferensi (pengguna_id, nonaktif) VALUES (?, ?) ON DUPLICATE KEY UPDATE nonaktif = VALUES(nonaktif)', [user.id, JSON.stringify(daftar)]);
  return getPreferensi(user);
}

// =============================================================================
// PENGIRIMAN
// =============================================================================
/**
 * Kirim satu pesan ke semua perangkat seorang pengguna — SEKALI per (jenis, ref, pengguna).
 * @returns {Promise<{ dikirim:boolean, perangkat:number, terkirim:number }>}
 */
export async function kirimKePengguna(cfg, penggunaId, { jenis, refId, pesan, urgency = 'normal' }) {
  const klaim = await query('INSERT IGNORE INTO push_kirim (jenis, ref_id, pengguna_id) VALUES (?, ?, ?)', [jenis, refId, penggunaId]);
  if (!klaim.affectedRows) return { dikirim: false, perangkat: 0, terkirim: 0 };
  const subs = await query('SELECT id, endpoint, p256dh, auth FROM push_langganan WHERE pengguna_id = ? AND vapid_kunci = ?', [penggunaId, cfg.publicKey]);
  let terkirim = 0;
  await Promise.all(
    subs.map(async (s) => {
      const mulai = Date.now();
      let origin = '';
      try {
        const u = await validasiEndpoint(s.endpoint, cfg); // cek ulang saat kirim (DNS bisa berubah)
        origin = u.origin;
        const r = await WP.kirimPush(s, pesan, { ...cfg, urgency, topic: pesan.tag ? sha256(pesan.tag).slice(0, 32) : null });
        if (r.kedaluwarsa) {
          await query('DELETE FROM push_langganan WHERE id = ?', [s.id]);
        } else if (r.ok) {
          terkirim += 1;
          await query('UPDATE push_langganan SET terakhir_kirim_at = NOW(), terakhir_status = ?, gagal_beruntun = 0 WHERE id = ?', [r.status, s.id]);
        } else {
          await query('UPDATE push_langganan SET terakhir_status = ?, gagal_beruntun = gagal_beruntun + 1 WHERE id = ?', [r.status, s.id]);
        }
        // Log integrasi: hanya origin layanan push (path endpoint = token langganan) & jenis, tanpa isi.
        await logIntegrasi({ kode: KODE, method: 'POST', endpoint: origin, statusHttp: r.status, kodeRespon: r.kedaluwarsa ? 'KEDALUWARSA' : r.ok ? 'OK' : 'GAGAL', pesan: `${jenis}${r.ok ? '' : `: ${r.pesan ?? ''}`}`, durasiMs: Date.now() - mulai, penggunaId });
      } catch (err) {
        await query('UPDATE push_langganan SET terakhir_status = NULL, gagal_beruntun = gagal_beruntun + 1 WHERE id = ?', [s.id]);
        await logIntegrasi({ kode: KODE, method: 'POST', endpoint: origin || null, kodeRespon: 'GALAT', pesan: `${jenis}: ${err.name === 'TimeoutError' ? 'batas waktu habis' : err.message}`, durasiMs: Date.now() - mulai, penggunaId });
      }
    }),
  );
  await query('UPDATE push_kirim SET jumlah_perangkat = ?, terkirim = ? WHERE jenis = ? AND ref_id = ? AND pengguna_id = ?', [subs.length, terkirim, jenis, refId, penggunaId]);
  return { dikirim: true, perangkat: subs.length, terkirim };
}

/** Pengguna aktif yang berlangganan & berizin menerima push (izin efektif dihitung di sini). */
async function penerimaBerlangganan(kunci) {
  const rows = await query(
    `SELECT u.id, u.nakes_id, u.unit_ids, u.izin_tambah, u.izin_kurang, r.izin AS peran_izin, pp.nonaktif
       FROM pengguna u JOIN peran r ON r.id = u.peran_id LEFT JOIN push_preferensi pp ON pp.pengguna_id = u.id
      WHERE u.aktif = 1 AND u.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM push_langganan pl WHERE pl.pengguna_id = u.id AND pl.vapid_kunci = ?)`,
    [kunci],
  );
  const map = new Map();
  for (const r of rows) {
    const izin = effectivePermissions(r.peran_izin, r.izin_tambah, r.izin_kurang);
    if (!hasPermission(izin, 'notifikasi_push.terima')) continue;
    map.set(Number(r.id), {
      id: Number(r.id),
      nakesId: r.nakes_id == null ? null : Number(r.nakes_id),
      unitIds: Array.isArray(r.unit_ids) ? r.unit_ids.map(Number) : null,
      izin,
      nonaktif: new Set(Array.isArray(r.nonaktif) ? r.nonaktif : []),
    });
  }
  return map;
}

const LABEL_KONSUL = { KONSUL: 'konsultasi', RAWAT_BERSAMA: 'rawat bersama', ALIH_RAWAT: 'alih rawat' };

/**
 * Kumpulkan peristiwa yang perlu diberitahukan (fungsi baca saja).
 * @returns {Promise<Array<{ jenis:string, refId:number, penerima:number[], pesan:object, urgency:string }>>}
 */
export async function kumpulkanPeristiwa(penerima, sekarang = new Date()) {
  const out = [];
  const byNakes = new Map();
  for (const p of penerima.values()) if (p.nakesId) byNakes.set(p.nakesId, [...(byNakes.get(p.nakesId) ?? []), p.id]);
  const nakesIds = [...byNakes.keys()];
  const penggunaIds = [...penerima.keys()];
  const dariNakes = (...ids) => ids.filter(Boolean).flatMap((n) => byNakes.get(Number(n)) ?? []);

  // ---- Nilai kritis laboratorium ----
  const kritis = await query(
    `SELECT o.id, k.id AS kunjungan_id, k.dokter_id, o.dokter_pengirim_id, u.nama AS unit_nama,
            (SELECT GROUP_CONCAT(ps.pengguna_id) FROM pasien_saya_penugasan ps WHERE ps.kunjungan_id = k.id) AS penugasan
       FROM order_penunjang o JOIN kunjungan k ON k.id = o.kunjungan_id JOIN unit u ON u.id = k.unit_id
      WHERE o.status <> 'BATAL' AND o.jenis = 'LAB'
        AND EXISTS (SELECT 1 FROM order_penunjang_item oi JOIN hasil_lab h ON h.order_item_id = oi.id
                     WHERE oi.order_id = o.id AND h.flag IN ('HH','LL') AND h.updated_at >= NOW() - INTERVAL 2 HOUR)
      LIMIT 200`,
  );
  for (const r of kritis) {
    const ids = [...dariNakes(r.dokter_id, r.dokter_pengirim_id), ...String(r.penugasan ?? '').split(',').filter(Boolean).map(Number)];
    out.push({
      jenis: 'KRITIS_LAB',
      refId: Number(r.id),
      penerima: ids,
      urgency: 'high',
      pesan: { title: 'Nilai kritis laboratorium', body: `Ada hasil lab bernilai kritis untuk pasien Anda (${r.unit_nama}). Segera tinjau di SIMRS.`, url: '/pasien-saya', tag: `kritis-${r.id}`, urgent: true },
    });
  }

  // ---- Konsultasi masuk ----
  const konsul = await query(
    `SELECT ks.id, ks.ke_nakes_id, ks.ke_unit_id, ks.jenis, ks.urgensi, u.nama AS dari_unit
       FROM konsul ks JOIN unit u ON u.id = ks.dari_unit_id
      WHERE ks.status = 'DIMINTA' AND ks.created_at >= NOW() - INTERVAL 2 HOUR LIMIT 200`,
  );
  for (const r of konsul) {
    let ids = [];
    if (r.ke_nakes_id) ids = dariNakes(r.ke_nakes_id);
    else if (r.ke_unit_id) {
      ids = [...penerima.values()]
        .filter((p) => p.nakesId && p.unitIds?.includes(Number(r.ke_unit_id)) && hasPermission(p.izin, 'konsul.jawab'))
        .map((p) => p.id);
    }
    const cito = r.urgensi === 'CITO';
    out.push({
      jenis: 'KONSUL',
      refId: Number(r.id),
      penerima: ids,
      urgency: cito ? 'high' : 'normal',
      pesan: { title: cito ? 'Konsultasi CITO masuk' : 'Konsultasi masuk', body: `Permintaan ${LABEL_KONSUL[r.jenis] ?? 'konsultasi'} baru dari ${r.dari_unit}.`, url: '/konsul', tag: `konsul-${r.id}`, urgent: cito },
    });
  }

  // ---- Verifikasi CPPT tertunda: ringkasan harian ----
  if (sekarang.getHours() >= 7 && nakesIds.length) {
    const cppt = await query(
      `SELECT x.nakes_id, COUNT(DISTINCT x.id) AS n FROM (
         SELECT c.id, k.dokter_id AS nakes_id FROM cppt c JOIN kunjungan k ON k.id = c.kunjungan_id
          WHERE c.is_verified = 0 AND c.deleted_at IS NULL AND c.waktu <= NOW() - INTERVAL 6 HOUR AND k.dokter_id IN (?)
         UNION ALL
         SELECT c.id, c.tbak_pemberi_id FROM cppt c
          WHERE c.is_verified = 0 AND c.deleted_at IS NULL AND c.waktu <= NOW() - INTERVAL 6 HOUR AND c.tbak_pemberi_id IN (?)
       ) x GROUP BY x.nakes_id`,
      [nakesIds, nakesIds],
    );
    const hari = Number(formatDate(sekarang).replaceAll('-', ''));
    for (const r of cppt) {
      const ids = dariNakes(r.nakes_id).filter((id) => hasPermission(penerima.get(id).izin, 'rme.verifikasi'));
      if (!ids.length || !Number(r.n)) continue;
      out.push({
        jenis: 'CPPT',
        refId: hari,
        penerima: ids,
        urgency: 'normal',
        pesan: { title: 'Verifikasi CPPT tertunda', body: `${Number(r.n)} CPPT menunggu verifikasi Anda (lebih dari 6 jam).`, url: '/verifikasi-cppt', tag: 'cppt-verifikasi', urgent: false },
      });
    }
  }

  // ---- Dokumen TTE menunggu ----
  if (penggunaIds.length) {
    const tte = await query(
      `SELECT d.id, d.penandatangan_id FROM tte_dokumen d
        WHERE d.status = 'MENUNGGU' AND d.penandatangan_id IN (?) AND d.created_at >= NOW() - INTERVAL 24 HOUR LIMIT 200`,
      [penggunaIds],
    );
    for (const r of tte) {
      out.push({
        jenis: 'TTE',
        refId: Number(r.id),
        penerima: [Number(r.penandatangan_id)],
        urgency: 'normal',
        pesan: { title: 'Dokumen menunggu tanda tangan', body: 'Ada dokumen yang menunggu tanda tangan elektronik Anda.', url: '/tte', tag: `tte-${r.id}`, urgent: false },
      });
    }
  }

  // ---- Aktivasi RRT / Code Blue ----
  const rrt = await query(
    `SELECT a.id, a.jenis, a.lokasi, u.nama AS unit_nama, k.dokter_id
       FROM rrt_aktivasi a LEFT JOIN unit u ON u.id = a.unit_id LEFT JOIN kunjungan k ON k.id = a.kunjungan_id
      WHERE a.status = 'AKTIF' AND a.diaktifkan_at >= NOW() - INTERVAL 30 MINUTE LIMIT 50`,
  );
  if (rrt.length) {
    const tim = [...penerima.values()].filter((p) => hasPermission(p.izin, 'rrt.respon')).map((p) => p.id);
    for (const r of rrt) {
      const label = r.jenis === 'CODE_BLUE' ? 'CODE BLUE' : 'RRT';
      const lokasi = [r.unit_nama, r.lokasi].filter(Boolean).join(' — ') || 'lihat papan RRT';
      out.push({
        jenis: 'RRT',
        refId: Number(r.id),
        penerima: [...tim, ...dariNakes(r.dokter_id)],
        urgency: 'high',
        pesan: { title: `AKTIVASI ${label}`, body: `Lokasi: ${lokasi}`, url: '/rrt', tag: `rrt-${r.id}`, urgent: true },
      });
    }
  }
  return out;
}

/**
 * Satu putaran pekerja: bersihkan langganan tak berlaku, kumpulkan peristiwa, kirim (sekali per pengguna).
 * @returns {Promise<{ lewati?:string, dihapus?:number, peristiwa?:number, dikirim?:number }>}
 */
export async function prosesPush(sekarang = new Date()) {
  const cfg = await konfigPush({ wajib: false });
  if (!cfg) return { lewati: 'nonaktif' };
  const dihapus = await bersihkanLangganan(cfg.publicKey);
  // Jejak "sekali kirim" hanya perlu selama jendela peristiwa (≤ 24 jam) — simpan 30 hari untuk penelusuran.
  await query('DELETE FROM push_kirim WHERE created_at < NOW() - INTERVAL 30 DAY LIMIT 5000');
  const penerima = await penerimaBerlangganan(cfg.publicKey);
  if (!penerima.size) return { dihapus, peristiwa: 0, dikirim: 0 };
  const peristiwa = await kumpulkanPeristiwa(penerima, sekarang);
  let dikirim = 0;
  for (const ev of peristiwa) {
    for (const pid of new Set(ev.penerima.map(Number))) {
      if (dikirim >= MAKS_PESAN_PER_PUTARAN) return { dihapus, peristiwa: peristiwa.length, dikirim };
      const p = penerima.get(pid);
      if (!p) continue;
      // Preferensi dihormati — kecuali alarm RRT bagi anggota tim (izin rrt.respon), lihat setPreferensi.
      if (p.nonaktif.has(ev.jenis) && !(ev.jenis === 'RRT' && hasPermission(p.izin, 'rrt.respon'))) continue;
      const r = await kirimKePengguna(cfg, pid, { jenis: ev.jenis, refId: ev.refId, pesan: { ...ev.pesan, jenis: ev.jenis }, urgency: ev.urgency });
      if (r.dikirim) dikirim += 1;
    }
  }
  return { dihapus, peristiwa: peristiwa.length, dikirim };
}

/** Kirim notifikasi uji ke perangkat sendiri. */
export async function kirimUji(user) {
  const cfg = await konfigPush();
  const subs = await queryOne('SELECT COUNT(*) AS n FROM push_langganan WHERE pengguna_id = ? AND vapid_kunci = ?', [user.id, cfg.publicKey]);
  if (!Number(subs.n)) throw Conflict('Belum ada perangkat yang berlangganan untuk akun Anda. Aktifkan notifikasi di perangkat ini terlebih dahulu.');
  // ref unik per permintaan (detik) → tidak bentrok dengan jejak "sekali kirim".
  const r = await kirimKePengguna(cfg, user.id, {
    jenis: 'UJI',
    refId: Math.floor(Date.now() / 1000),
    pesan: { title: 'Uji notifikasi SIMRS', body: 'Notifikasi perangkat ini sudah aktif.', url: '/pasien-saya', tag: 'uji', urgent: false, jenis: 'UJI' },
  });
  if (!r.dikirim) throw Conflict('Tunggu sebentar sebelum mengirim uji berikutnya.');
  return { perangkat: r.perangkat, terkirim: r.terkirim };
}

// =============================================================================
// ADMIN: status & bangkitkan kunci VAPID
// =============================================================================
export async function statusAdmin() {
  const cfg = await getIntegrasi(KODE);
  const siap = await konfigPush({ wajib: false });
  let alasan = null;
  if (!siap) {
    try {
      await konfigPush({ wajib: true });
    } catch (err) {
      alasan = err.message;
    }
  }
  const [lg, kirim] = await Promise.all([
    queryOne('SELECT COUNT(*) AS n, COUNT(DISTINCT pengguna_id) AS pengguna FROM push_langganan'),
    queryOne("SELECT COUNT(*) AS n, COALESCE(SUM(terkirim), 0) AS terkirim FROM push_kirim WHERE created_at >= NOW() - INTERVAL 24 HOUR AND jenis <> 'UJI'"),
  ]);
  return {
    aktif: Boolean(cfg.aktif),
    siap: Boolean(siap),
    alasan,
    mode: cfg.mode,
    subject: cfg.konfigurasi?.subject ?? null,
    public_key: cfg.konfigurasi?.public_key ?? null,
    kunci_privat_terisi: Boolean(cfg.rahasia?.private_key),
    langganan: Number(lg.n),
    pengguna_berlangganan: Number(lg.pengguna),
    peristiwa_24j: Number(kirim.n),
    terkirim_24j: Number(kirim.terkirim),
  };
}

/**
 * Bangkitkan pasangan kunci VAPID baru & simpan (publik → konfigurasi, privat → brankas terenkripsi).
 * Status aktif/mode integrasi TIDAK diubah. Rotasi kunci membatalkan semua langganan lama.
 */
export async function bangkitkanVapid({ ganti, subject }, userId) {
  const row = await queryOne('SELECT aktif, mode, konfigurasi, rahasia FROM integrasi WHERE kode = ?', [KODE]);
  let rahasia = {};
  try {
    rahasia = row?.rahasia ? decryptSecret(row.rahasia) ?? {} : {};
  } catch {
    rahasia = {};
  }
  const konfigurasi = { ...(row?.konfigurasi ?? {}) };
  const adaKunci = Boolean(konfigurasi.public_key && rahasia.private_key);
  if (adaKunci && !ganti) throw Conflict('Kunci VAPID sudah ada. Centang "ganti kunci" untuk merotasi — semua perangkat harus mengaktifkan notifikasi ulang.');
  const subj = subject ?? konfigurasi.subject ?? '';
  if (!subjekValid(String(subj))) throw ValidationError({ subject: 'Isi kontak VAPID: mailto:alamat@rs.id atau https://…' });
  const k = WP.bangkitkanKunciVapid();
  konfigurasi.public_key = k.publicKey;
  konfigurasi.subject = subj;
  rahasia.private_key = k.privateKey;
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia, updated_by) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia), updated_by = VALUES(updated_by)`,
    [KODE, row?.aktif ? 1 : 0, row?.mode ?? 'DEV', JSON.stringify(konfigurasi), encryptSecret(rahasia), userId],
  );
  invalidateIntegrasi(KODE);
  const r = await query('DELETE FROM push_langganan WHERE vapid_kunci <> ?', [k.publicKey]);
  return { public_key: k.publicKey, subject: subj, langganan_dihapus: r.affectedRows, dirotasi: adaKunci };
}

