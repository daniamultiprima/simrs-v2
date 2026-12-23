/**
 * PUSAT NOTIFIKASI — WhatsApp & Email.
 *
 * - Template berisi {placeholder}; pemicu (event pelayanan) memilih template aktif.
 * - Setiap pesan masuk ANTRIAN dulu → dikirim oleh pekerja berkala dengan retry
 *   (backoff eksponensial, maks 5 percobaan). Satu peristiwa tidak dikirim dua kali
 *   (UNIQUE template + referensi).
 * - Persetujuan pasien (UU 27/2022 PDP): pesan ke pasien hanya dikirim bila pasien
 *   mengizinkan kanal tersebut. Pengecualian: kode OTP portal yang DIMINTA pasien sendiri.
 * - Isi pesan tidak dicatat di log integrasi (bisa berisi data kesehatan) — hanya
 *   template & tujuan tersamar.
 * - [N2-31] WhatsApp: bila integrasi WHATSAPP_CLOUD (Cloud API resmi Meta) aktif, pesan dikirim lewat
 *   wa-cloud.js — teks bebas hanya di dalam jendela layanan 24 jam, di luar itu template HSM yang
 *   dipetakan di notifikasi_template (wa_template_nama + wa_parameter). Bila nonaktif → gateway generik.
 * - [N2-24/N2-31] Opt-out: tujuan di notifikasi_optout (balasan STOP / permintaan ke petugas) tidak
 *   dikirimi pesan apa pun kecuali kode OTP yang diminta sendiri.
 * - WhatsApp scan QR (WHATSAPP_BAILEYS, wa-baileys.js — tidak resmi): urutan pengirim WA =
 *   Cloud API (aktif) → Baileys (aktif & TERHUBUNG) → gateway HTTP generik (aktif). Baileys aktif tetapi
 *   belum terhubung & gateway generik nonaktif → galat SEMENTARA (antrean mencoba lagi nanti).
 */
import { query, queryOne } from '../../db/pool.js';
import { getIntegrasi, logIntegrasi, registerTester } from '../../core/integrasi.js';
import { onEvent } from '../../core/events.js';
import { formatDateTime } from '../../utils/date.js';
import { sendMail } from './smtp.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { formatTelepon } from '../../core/standar/index.js';
import { bodyTeks, bodyTemplate, dalamJendela, kirimCloud, waId, KODE_INTEGRASI as KODE_CLOUD, GRAPH_RESMI, VERSI_BAWAAN } from './wa-cloud.js';
import * as waBaileys from './wa-baileys.js';

const MAKS_PERCOBAAN = 5;
const MAKS_PER_TUJUAN_PER_JAM = 20;

/** Samarkan tujuan untuk log/tampilan: 0812****890 / an***@mail.com */
export function samarkan(tujuan) {
  const s = String(tujuan ?? '');
  if (s.includes('@')) {
    const [u, d] = s.split('@');
    return `${u.slice(0, 2)}***@${d}`;
  }
  return s.length > 6 ? `${s.slice(0, 4)}****${s.slice(-3)}` : '****';
}

/**
 * Normalisasi no HP → format gateway WA "6281234567890" (E.164 tanpa "+"), memakai standar telepon
 * (sama dengan waId Cloud API). Nomor luar negeri ("+60 12…") ikut dikenali. Tidak valid → null
 * (pesan TIDAK dikirim, ditandai gagal permanen).
 */
export const normalisasiHp = waId;

/**
 * Semua bentuk penulisan yang mungkin tersimpan untuk satu nomor WA (`wa` = E.164 tanpa "+"):
 * standar E.164 "+62812…", "62812…", dan data lama "0812…", "812…", "0812-3456-7890", "0812 3456 7890",
 * "+62 812-3456-7890". Dipakai untuk `no_hp IN (?)` / `tujuan IN (?)`.
 * @param {string|null} wa
 * @returns {string[]}
 */
export function variasiTelepon(wa) {
  const t = String(wa ?? '');
  if (!t) return [];
  if (!t.startsWith('62')) return [t, `+${t}`];
  const nsn = t.slice(2);
  const lokal = formatTelepon(`+${t}`);
  return [...new Set([t, `+${t}`, `0${nsn}`, nsn, lokal, lokal.replace(/-/g, ' '), formatTelepon(`+${t}`, 'internasional')])];
}

/** 150000 → "Rp150.000" (untuk placeholder {total}). */
export const rupiah = (v) => `Rp${Math.round(Number(v) || 0).toLocaleString('id-ID')}`;

/** Pesan berisi kode OTP portal (isinya tidak boleh ditampilkan / dikirim ulang). */
export const pesanOtp = (m) => m?.ref_tipe === 'portal_otp' || String(m?.template_kode ?? '').startsWith('OTP_');

/** Ganti {placeholder} dengan nilai; placeholder tak dikenal → dikosongkan. */
export function render(teks, data = {}) {
  return String(teks ?? '').replace(/\{([a-z_]+)\}/gi, (_m, k) => (data[k] === undefined || data[k] === null ? '' : String(data[k])));
}

// =============================================================================
// PENGIRIM
// =============================================================================
/**
 * Kirim WA lewat Cloud API: teks bila dalam jendela 24 jam, selain itu template HSM terpetakan.
 * @returns {Promise<{ ok:true, provider:'WA_CLOUD', msgId:string|null }>}
 */
async function kirimWaCloud(cfg, tujuan, isi, { templateKode = null, variabel = null } = {}) {
  const to = waId(tujuan);
  if (!to || to.length < 9) throw Object.assign(new Error('Nomor WhatsApp tidak valid'), { permanen: true });
  const pc = await queryOne('SELECT terakhir_masuk_at FROM wa_percakapan WHERE wa_id = ?', [to]);
  let body;
  if (dalamJendela(pc?.terakhir_masuk_at)) {
    body = bodyTeks(to, isi);
  } else {
    const t = templateKode ? await queryOne('SELECT kode, wa_template_nama, wa_template_bahasa, wa_parameter, wa_kategori FROM notifikasi_template WHERE kode = ?', [templateKode]) : null;
    if (!t?.wa_template_nama) {
      throw Object.assign(new Error(`Di luar jendela layanan 24 jam: template HSM WhatsApp belum dipetakan${templateKode ? ` untuk ${templateKode}` : ''}`), { permanen: true });
    }
    const keys = Array.isArray(t.wa_parameter) ? t.wa_parameter : [];
    const vars = typeof variabel === 'string' ? JSON.parse(variabel) : variabel;
    body = bodyTemplate(to, {
      nama: t.wa_template_nama,
      bahasa: t.wa_template_bahasa || cfg.konfigurasi?.bahasa_template || 'id',
      parameter: keys.map((k) => (vars && vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : '')),
      kategori: t.wa_kategori,
    });
  }
  const { msgId } = await kirimCloud(cfg, body);
  return { ok: true, provider: 'WA_CLOUD', msgId };
}

/**
 * Pilih pengirim WhatsApp (fungsi murni — diuji di tests/wa-baileys.test.js).
 * @param {{ cloud:boolean, baileys:boolean, baileysTerhubung:boolean, gateway:boolean }} s  status integrasi
 * @returns {'CLOUD'|'BAILEYS'|'BAILEYS_BELUM_TERHUBUNG'|'GATEWAY'|'NONAKTIF'}
 */
export function pilihPengirimWa({ cloud, baileys, baileysTerhubung, gateway }) {
  if (cloud) return 'CLOUD';
  if (baileys && baileysTerhubung) return 'BAILEYS';
  if (gateway) return 'GATEWAY';
  return baileys ? 'BAILEYS_BELUM_TERHUBUNG' : 'NONAKTIF';
}

/**
 * Kirim WA lewat pengirim yang aktif (lihat pilihPengirimWa).
 * `deps.integrasi` hanya untuk uji unit (tanpa DB); bawaan getIntegrasi.
 */
export async function kirimWa(tujuan, isi, opsi = {}, { integrasi = getIntegrasi } = {}) {
  const [cloud, baileys, cfg] = await Promise.all([integrasi(KODE_CLOUD), integrasi(waBaileys.KODE_BAILEYS), integrasi('WHATSAPP')]);
  const pilihan = pilihPengirimWa({ cloud: cloud.aktif, baileys: baileys.aktif, baileysTerhubung: waBaileys.terhubung(), gateway: cfg.aktif });
  if (pilihan === 'CLOUD') return kirimWaCloud(cloud, tujuan, isi, opsi);
  if (pilihan === 'BAILEYS') return waBaileys.kirimTeks(tujuan, isi, baileys);
  if (pilihan === 'BAILEYS_BELUM_TERHUBUNG') {
    if (!normalisasiHp(tujuan)) throw Object.assign(new Error('Nomor WhatsApp tidak valid'), { permanen: true });
    throw Object.assign(new Error(waBaileys.PESAN_BELUM_TERHUBUNG), { permanen: false });
  }
  if (pilihan === 'NONAKTIF') throw new Error('WhatsApp gateway belum diaktifkan');
  const url = cfg.konfigurasi.url;
  if (!url) throw new Error('Endpoint WhatsApp belum diisi');
  const to = normalisasiHp(tujuan);
  // Nomor tidak valid → jangan dikirim ke gateway (dulu diteruskan apa adanya); gagal permanen, dicatat.
  if (!to) throw Object.assign(new Error('Nomor WhatsApp tidak valid'), { permanen: true });
  const started = Date.now();
  let status = null;
  try {
    // Format generik — kebanyakan gateway menerima JSON {to, message}; sesuaikan bila perlu.
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.rahasia.token ?? ''}` },
      body: JSON.stringify({ to, from: cfg.konfigurasi.pengirim ?? undefined, message: isi }),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error', // anti SSRF: jangan ikuti pengalihan ke host lain
    });
    status = res.status;
    if (!res.ok) {
      const e = new Error(`Gateway WA menolak (${res.status})`);
      // 4xx (kecuali 408/429) = nomor/format/token ditolak → tidak dicoba ulang otomatis.
      e.permanen = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
      throw e;
    }
    return { ok: true, provider: 'WA_GATEWAY', msgId: null };
  } finally {
    await logIntegrasi({ kode: 'WHATSAPP', method: 'POST', endpoint: 'kirim-pesan', statusHttp: status, kodeRespon: status, pesan: `ke ${samarkan(tujuan)}`, durasiMs: Date.now() - started });
  }
}

async function kirimEmail(tujuan, subjek, isi) {
  const cfg = await getIntegrasi('SMTP');
  if (!cfg.aktif) throw new Error('Email (SMTP) belum diaktifkan');
  const k = cfg.konfigurasi;
  const started = Date.now();
  let hasil = 'GAGAL';
  try {
    await sendMail(
      { host: k.host, port: Number(k.port) || undefined, secure: Boolean(k.secure), user: k.user, password: cfg.rahasia.password, from: k.from || k.user },
      { to: tujuan, subject: subjek || '(tanpa subjek)', text: isi },
    );
    hasil = 'OK';
    return { ok: true, provider: 'SMTP', msgId: null };
  } finally {
    await logIntegrasi({ kode: 'SMTP', method: 'SMTP', endpoint: 'kirim-email', kodeRespon: hasil, pesan: `ke ${samarkan(tujuan)}`, durasiMs: Date.now() - started });
  }
}

/**
 * Kirim langsung (tanpa antrian) — dipakai "Kirim uji" admin & oleh pekerja.
 * @returns {Promise<{ ok:true, provider:string, msgId:string|null }>}
 */
export async function kirimLangsung({ kanal, tujuan, subjek, isi, templateKode = null, variabel = null }) {
  if (kanal === 'WA') return kirimWa(tujuan, isi, { templateKode, variabel });
  if (kanal === 'EMAIL') return kirimEmail(tujuan, subjek, isi);
  throw new Error('Kanal tidak dikenal');
}

// Uji koneksi dari Konsol Super Admin.
registerTester('SMTP', async (cfg) => {
  const k = cfg.konfigurasi;
  await sendMail({ host: k.host, port: Number(k.port) || undefined, secure: Boolean(k.secure), user: k.user, password: cfg.rahasia.password, from: k.from || k.user }, {}, { onlyVerify: true });
  return { ok: true, pesan: `Terhubung & login ke ${k.host} berhasil` };
});
registerTester(KODE_CLOUD, async (cfg) => {
  const k = cfg.konfigurasi ?? {};
  if (!k.phone_number_id) return { ok: false, pesan: 'Phone Number ID belum diisi' };
  if (!cfg.rahasia?.access_token) return { ok: false, pesan: 'Access token belum diisi' };
  if (!cfg.rahasia?.app_secret || !cfg.rahasia?.verify_token) return { ok: false, pesan: 'App Secret & verify token webhook belum diisi (status kirim/baca & chatbot tidak akan berjalan)' };
  // Node nomor telepon (Graph API): GET /<versi>/<PHONE_NUMBER_ID>?fields=display_phone_number,verified_name,quality_rating
  const versi = /^v\d{1,3}\.\d{1,2}$/.test(String(k.versi_api ?? '')) ? k.versi_api : VERSI_BAWAAN;
  const host = cfg.mode !== 'PROD' && k.api_url ? String(k.api_url).replace(/\/+$/, '') : GRAPH_RESMI;
  const res = await fetch(`${host}/${versi}/${encodeURIComponent(k.phone_number_id)}?fields=display_phone_number,verified_name,quality_rating`, {
    headers: { Authorization: `Bearer ${cfg.rahasia.access_token}` },
    signal: AbortSignal.timeout(10_000),
    redirect: 'error',
  });
  const j = await res.json().catch(() => null);
  if (!res.ok) return { ok: false, pesan: `Ditolak (${j?.error?.code ?? res.status}): ${String(j?.error?.message ?? 'periksa token & Phone Number ID').slice(0, 150)}` };
  return { ok: true, pesan: `Terhubung: ${j?.verified_name ?? '-'} (${j?.display_phone_number ?? '-'}), kualitas ${j?.quality_rating ?? '-'}` };
});
registerTester(waBaileys.KODE_BAILEYS, async (cfg) => {
  const s = waBaileys.status();
  const catatan = cfg.aktif ? '' : ' (integrasi belum diaktifkan — pesan notifikasi belum dikirim lewat nomor ini)';
  if (s.status === 'TERHUBUNG') return { ok: true, pesan: `Terhubung sebagai ${s.nama ?? '-'} (${s.nomor ?? '-'})${catatan}` };
  if (!s.diizinkan) return { ok: false, pesan: 'Dimatikan di instans server ini (WA_BAILEYS=0)' };
  if (s.status === 'MENUNGGU_SCAN') return { ok: false, pesan: 'Menunggu QR dipindai dari WhatsApp di HP' };
  if (s.status === 'MENGHUBUNGKAN') return { ok: false, pesan: `Sedang menghubungkan${s.galat ? ` — ${s.galat}` : ''}` };
  return { ok: false, pesan: s.galat ?? 'Belum terhubung — klik Hubungkan lalu pindai QR' };
});
registerTester('WHATSAPP', async (cfg) => {
  if (!cfg.konfigurasi.url) return { ok: false, pesan: 'Endpoint belum diisi' };
  if (!cfg.rahasia.token) return { ok: false, pesan: 'Token belum diisi' };
  return { ok: true, pesan: 'Konfigurasi lengkap. Gunakan menu Notifikasi → Kirim uji untuk mengirim pesan percobaan.' };
});

// =============================================================================
// ANTRIAN
// =============================================================================
async function izinPasien(pasienId) {
  const r = await queryOne('SELECT izin_wa, izin_email FROM pasien_notifikasi WHERE pasien_id = ?', [pasienId]);
  return { WA: Boolean(r?.izin_wa), EMAIL: Boolean(r?.izin_email) };
}

/** Bentuk tujuan untuk daftar opt-out: WA → 62xxxxxxxxxx, email → huruf kecil. */
export function tujuanOptout(kanal, tujuan) {
  return kanal === 'WA' ? waId(tujuan) : String(tujuan ?? '').trim().toLowerCase() || null;
}

/** Apakah tujuan ini meminta berhenti menerima pesan. */
export async function sudahOptout(kanal, tujuan, conn) {
  const t = tujuanOptout(kanal, tujuan);
  if (!t) return false;
  return Boolean(await queryOne('SELECT id FROM notifikasi_optout WHERE kanal = ? AND tujuan = ?', [kanal, t], conn));
}

/** Variasi penulisan nomor/email yang mungkin tersimpan di kolom tujuan antrean. */
const variasiTujuan = (kanal, t) => (kanal === 'WA' ? variasiTelepon(t) : [t]);

/** Catat opt-out (idempoten). Pesan PENDING ke tujuan tsb ikut dibatalkan (kecuali OTP). */
export async function catatOptout({ kanal, tujuan, sumber, alasan = null, userId = null }) {
  const t = tujuanOptout(kanal, tujuan);
  if (!t) return null;
  await query('INSERT IGNORE INTO notifikasi_optout (kanal, tujuan, sumber, alasan, created_by) VALUES (?, ?, ?, ?, ?)', [kanal, t, sumber, alasan, userId]);
  await query(
    "UPDATE notifikasi_antrian SET status = 'DIBATALKAN', error = 'Opt-out penerima' WHERE status = 'PENDING' AND kanal = ? AND (ref_tipe IS NULL OR ref_tipe <> 'portal_otp') AND tujuan IN (?)",
    [kanal, variasiTujuan(kanal, t)],
  );
  return t;
}

export async function hapusOptout(kanal, tujuan) {
  const t = tujuanOptout(kanal, tujuan);
  if (!t) return false;
  const r = await query('DELETE FROM notifikasi_optout WHERE kanal = ? AND tujuan = ?', [kanal, t]);
  return r.affectedRows > 0;
}

/** Apakah kanal punya pengirim yang aktif (Cloud API / WhatsApp scan QR / gateway WA, atau SMTP). */
export async function kanalAktif(kanal) {
  if (kanal === 'WA') return (await getIntegrasi(KODE_CLOUD)).aktif || (await getIntegrasi(waBaileys.KODE_BAILEYS)).aktif || (await getIntegrasi('WHATSAPP')).aktif;
  if (kanal === 'EMAIL') return (await getIntegrasi('SMTP')).aktif;
  return false;
}

/**
 * Masukkan pesan ke antrian.
 * @param {{ templateKode?:string|null, kanal:'WA'|'EMAIL', tujuan:string, pasienId?:number|null, subjek?:string|null, isi:string,
 *           refTipe?:string|null, refId?:number|null, kirimSetelah?:Date|string|null, wajibIzin?:boolean, variabel?:Record<string, any>|null }} m
 * @returns {Promise<{ id:number|null, alasan?:string }>}
 */
export async function antrikan(m, conn) {
  if (!m.tujuan) return { id: null, alasan: 'Tujuan kosong' };
  if (m.pasienId && m.wajibIzin !== false) {
    const izin = await izinPasien(m.pasienId);
    if (!izin[m.kanal]) return { id: null, alasan: `Pasien belum menyetujui notifikasi ${m.kanal}` };
  }
  // Opt-out (STOP) dihormati untuk semua pesan, kecuali kode OTP yang diminta penerima sendiri.
  if (m.refTipe !== 'portal_otp' && (await sudahOptout(m.kanal, m.tujuan, conn))) return { id: null, alasan: 'Penerima telah berhenti berlangganan (opt-out)' };
  const recent = await queryOne('SELECT COUNT(*) AS n FROM notifikasi_antrian WHERE tujuan = ? AND created_at >= NOW() - INTERVAL 1 HOUR', [m.tujuan], conn);
  if (recent.n >= MAKS_PER_TUJUAN_PER_JAM) return { id: null, alasan: 'Batas pesan per jam untuk tujuan ini tercapai' };
  const kirimSetelah = m.kirimSetelah ? (m.kirimSetelah instanceof Date ? formatDateTime(m.kirimSetelah) : m.kirimSetelah) : formatDateTime();
  const r = await query(
    `INSERT IGNORE INTO notifikasi_antrian (template_kode, kanal, tujuan, pasien_id, subjek, isi, variabel, kirim_setelah, ref_tipe, ref_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [m.templateKode ?? null, m.kanal, String(m.tujuan).slice(0, 150), m.pasienId ?? null, m.subjek ?? null, m.isi, m.variabel ? JSON.stringify(m.variabel) : null, kirimSetelah, m.refTipe ?? null, m.refId ?? null],
    conn,
  );
  if (r.affectedRows === 0) return { id: null, alasan: 'Sudah pernah diantrikan' };
  // Pesan yang segera dikirim (mis. OTP) tidak perlu menunggu jadwal pekerja.
  if (!m.kirimSetelah) setImmediate(() => void prosesAntrian(5).catch(() => {}));
  return { id: r.insertId };
}

/** Data dasar pasien & RS untuk placeholder. */
export async function dataPasien(pasienId) {
  const p = await queryOne('SELECT id, nama, no_rm, no_hp, email FROM pasien WHERE id = ?', [pasienId]);
  const rs = await queryOne("SELECT JSON_UNQUOTE(JSON_EXTRACT(nilai, '$.nama')) AS nama FROM pengaturan WHERE kunci = 'rumah_sakit'");
  return { p, rs: rs?.nama ?? 'Rumah Sakit' };
}

/**
 * Antrikan semua template AKTIF untuk sebuah pemicu ke seorang pasien.
 * Kanal dipilih sesuai template & ketersediaan kontak + izin.
 */
export async function picuUntukPasien({ pemicu, pasienId, data = {}, refTipe, refId, kirimSetelah }) {
  const templates = await query('SELECT * FROM notifikasi_template WHERE pemicu = ? AND aktif = 1', [pemicu]);
  if (!templates.length) return [];
  const { p, rs } = await dataPasien(pasienId);
  if (!p) return [];
  const vars = { nama: p.nama, no_rm: p.no_rm, rs, ...data };
  const hasil = [];
  for (const t of templates) {
    const tujuan = t.kanal === 'WA' ? p.no_hp : p.email;
    hasil.push(
      await antrikan({ templateKode: t.kode, kanal: t.kanal, tujuan, pasienId: p.id, subjek: render(t.subjek, vars), isi: render(t.isi, vars), refTipe, refId, kirimSetelah, variabel: vars }),
    );
  }
  return hasil;
}

// =============================================================================
// PEKERJA
// =============================================================================
let berjalan = false;

/** Proses pesan yang jatuh tempo. Klaim baris secara atomik agar tidak terkirim ganda. */
export async function prosesAntrian(batch = 20) {
  if (berjalan) return 0;
  berjalan = true;
  let n = 0;
  try {
    const rows = await query("SELECT id FROM notifikasi_antrian WHERE status = 'PENDING' AND kirim_setelah <= NOW() ORDER BY kirim_setelah, id LIMIT ?", [batch]);
    for (const { id } of rows) {
      // Klaim: tunda kirim_setelah 5 menit; hanya satu proses yang berhasil meng-update.
      const claim = await query(
        "UPDATE notifikasi_antrian SET percobaan = percobaan + 1, kirim_setelah = NOW() + INTERVAL 5 MINUTE WHERE id = ? AND status = 'PENDING' AND kirim_setelah <= NOW()",
        [id],
      );
      if (!claim.affectedRows) continue;
      const m = await queryOne('SELECT * FROM notifikasi_antrian WHERE id = ?', [id]);
      try {
        const r = await kirimLangsung({ kanal: m.kanal, tujuan: m.tujuan, subjek: m.subjek, isi: m.isi, templateKode: m.template_kode, variabel: m.variabel });
        // Variabel template tidak disimpan lagi setelah terkirim (minimisasi data, UU PDP).
        await query(
          "UPDATE notifikasi_antrian SET status = 'TERKIRIM', terkirim_at = NOW(), error = NULL, variabel = NULL, provider = ?, provider_msg_id = ?, status_provider = ? WHERE id = ?",
          [r?.provider ?? null, r?.msgId ?? null, r?.msgId ? 'SENT' : null, id],
        );
        n += 1;
      } catch (err) {
        // Kode OTP berlaku 5 menit: cukup 2 percobaan (tidak dikirim lagi setelah kedaluwarsa).
        const maks = m.ref_tipe === 'portal_otp' ? 2 : MAKS_PERCOBAAN;
        const gagal = err.permanen || m.percobaan >= maks;
        const tunda = 2 ** Math.min(m.percobaan, 6); // menit
        await query(
          `UPDATE notifikasi_antrian SET status = ?, error = ?, kirim_setelah = NOW() + INTERVAL ? MINUTE WHERE id = ?`,
          [gagal ? 'GAGAL' : 'PENDING', String(err.message).slice(0, 255), tunda, id],
        );
      }
    }
  } finally {
    berjalan = false;
  }
  return n;
}

let timer = null;
export function startWorker(intervalMs = 60_000) {
  if (timer || process.env.NODE_ENV === 'test') return;
  // Ber-kunci lintas instans (core/pekerja.js, N2-32); klaim baris atomik di atas tetap berlaku.
  timer = jadwalkanPekerja('notifikasi', intervalMs, () => prosesAntrian());
}

// =============================================================================
// PEMICU DARI EVENT PELAYANAN
// =============================================================================
const JENIS_LABEL = { LAB: 'laboratorium', RADIOLOGI: 'radiologi' };

/** Ambil tanggal kontrol dari catatan pulang ("Kontrol ulang: YYYY-MM-DD"). */
export function tanggalKontrol(catatan) {
  const m = /Kontrol ulang:\s*(\d{4}-\d{2}-\d{2})/.exec(String(catatan ?? ''));
  return m ? m[1] : null;
}

export function registerTriggers() {
  // Pengingat kontrol H-1 pukul 08.00.
  onEvent('kunjungan.selesai', async ({ kunjunganId }) => {
    const k = await queryOne('SELECT id, pasien_id, catatan FROM kunjungan WHERE id = ?', [kunjunganId]);
    const tgl = tanggalKontrol(k?.catatan);
    if (!tgl) return;
    const kirim = new Date(`${tgl}T08:00:00`);
    kirim.setDate(kirim.getDate() - 1);
    if (kirim.getTime() < Date.now()) return;
    const [y, mo, d] = tgl.split('-');
    await picuUntukPasien({ pemicu: 'KONTROL_H1', pasienId: k.pasien_id, data: { tanggal: `${d}-${mo}-${y}` }, refTipe: 'kunjungan', refId: k.id, kirimSetelah: kirim });
  });

  onEvent('penunjang.selesai', async ({ orderId, kunjunganId, jenis }) => {
    const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [kunjunganId]);
    if (k) await picuUntukPasien({ pemicu: 'HASIL_SIAP', pasienId: k.pasien_id, data: { jenis: JENIS_LABEL[jenis] ?? String(jenis).toLowerCase() }, refTipe: 'order_penunjang', refId: orderId });
  });

  onEvent('tagihan.final', async ({ tagihanId }) => {
    const t = await queryOne('SELECT t.id, t.no_tagihan, t.total, k.pasien_id FROM tagihan t JOIN kunjungan k ON k.id = t.kunjungan_id WHERE t.id = ?', [tagihanId]);
    if (t) await picuUntukPasien({ pemicu: 'TAGIHAN_FINAL', pasienId: t.pasien_id, data: { no_tagihan: t.no_tagihan, total: rupiah(t.total) }, refTipe: 'tagihan_final', refId: t.id });
  });

  onEvent('pembayaran.dibuat', async ({ tagihanId }) => {
    const t = await queryOne("SELECT t.id, t.no_tagihan, t.status, k.pasien_id FROM tagihan t JOIN kunjungan k ON k.id = t.kunjungan_id WHERE t.id = ?", [tagihanId]);
    if (t?.status === 'LUNAS') await picuUntukPasien({ pemicu: 'TAGIHAN_LUNAS', pasienId: t.pasien_id, data: { no_tagihan: t.no_tagihan }, refTipe: 'tagihan_lunas', refId: t.id });
  });

  // Slip gaji: email ke pegawai — HANYA pemberitahuan (tanpa nominal / lampiran).
  onEvent('gaji.diposting', async ({ periodeId }) => {
    const templates = await query("SELECT * FROM notifikasi_template WHERE pemicu = 'SLIP_GAJI' AND aktif = 1 AND kanal = 'EMAIL'");
    if (!templates.length || !periodeId) return;
    let rows = [];
    try {
      // Tabel milik modul penggajian — dibaca defensif agar modul ini tetap jalan bila skema berubah.
      rows = await query(
        `SELECT s.id, pg.nama, COALESCE(pg.email, u.email) AS email, CONCAT(LPAD(pr.bulan, 2, '0'), '/', pr.tahun) AS periode
           FROM gaji_slip s JOIN sdm_pegawai pg ON pg.id = s.pegawai_id
           LEFT JOIN pengguna u ON u.id = pg.pengguna_id
           LEFT JOIN gaji_periode pr ON pr.id = s.periode_id
          WHERE s.periode_id = ?`,
        [periodeId],
      );
    } catch (err) {
      console.error('[notifikasi] slip gaji: struktur tabel penggajian tidak sesuai —', err.message);
      return;
    }
    const rs = (await dataPasien(0)).rs;
    for (const r of rows) {
      for (const t of templates) {
        const vars = { nama: r.nama, periode: r.periode ?? '', rs };
        await antrikan({ templateKode: t.kode, kanal: 'EMAIL', tujuan: r.email, subjek: render(t.subjek, vars), isi: render(t.isi, vars), refTipe: 'gaji_slip', refId: r.id, wajibIzin: false });
      }
    }
  });
}
