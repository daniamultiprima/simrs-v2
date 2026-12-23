/**
 * CHATBOT WHATSAPP DUA ARAH (N3-06).
 *
 * Pesan masuk (webhook Cloud API / gateway) → percakapan per nomor (wa_percakapan) → menu:
 *   1 Cek antrean & status obat hari ini   (WAJIB identifikasi)
 *   2 Batalkan booking online              (WAJIB identifikasi)
 *   3 Jadwal dokter                        (informasi umum)
 *   4 Pengaduan → tiket komplain           (identitas opsional)
 *   5 Bicara dengan petugas → inbox petugas (modul wa.routes.js)
 *   STOP / MULAI → berhenti / berlangganan kembali pesan pemberitahuan.
 *
 * Identifikasi pasien yang aman: nomor WhatsApp pengirim (dijamin WhatsApp milik pengirim) HARUS sama
 * dengan No. HP pasien yang terdaftar di RS, DAN pasien mengetik tanggal lahirnya (+ No. RM bila satu
 * nomor dipakai beberapa pasien). Gagal 3× → dikunci 30 menit. Respons gagal selalu sama (tidak
 * membocorkan apakah nomor terdaftar). Verifikasi berlaku 30 menit.
 * Batas laju: maks 20 pesan masuk / 10 menit per nomor (selebihnya diabaikan, satu kali diberi tahu).
 * Balasan bot dikirim dalam jendela layanan 24 jam (pasien baru saja mengirim pesan) → teks/interaktif bebas.
 */
import { query, queryOne } from '../../db/pool.js';
import { emitTo } from '../../realtime/socket.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { estimasiAntrean, estimasiResep } from '../antrean/eta.js';
import { batalBooking, jadwal } from '../portal/portal.service.js';
import { buatKomplain, jumlahKomplain24Jam } from '../kepuasan/komplain.service.js';
import { catatOptout, hapusOptout, kirimLangsung, variasiTelepon } from './notifikasi.service.js';
import { bodyDaftar, bodyTeks, bodyTombol, cloudAktif, kirimCloud, waIdMasuk } from './wa-cloud.js';
import { variasiNoRm } from '../pasien/no-rm.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { audit } from '../../core/audit.js';

const SESI_MENIT = 30;
const VERIF_MENIT = 30;
const KUNCI_MENIT = 30;
const MAKS_GAGAL = 3;
const BATAS_PESAN = 20;
const JENDELA_LAJU_MENIT = 10;
const MAKS_KOMPLAIN_HARI = 3;

const MENU = [
  { id: 'm_antrean', no: '1', title: 'Cek antrean', description: 'Nomor antrean, perkiraan tunggu & status obat hari ini' },
  { id: 'm_batal', no: '2', title: 'Batalkan booking', description: 'Batalkan booking online poli' },
  { id: 'm_jadwal', no: '3', title: 'Jadwal dokter', description: 'Jadwal praktik 7 hari ke depan' },
  { id: 'm_komplain', no: '4', title: 'Pengaduan', description: 'Sampaikan keluhan, dapatkan nomor tiket' },
  { id: 'm_petugas', no: '5', title: 'Bicara dengan petugas', description: 'Diteruskan ke petugas pada jam layanan' },
];
const KATA_STOP = new Set(['STOP', 'BERHENTI', 'UNSUBSCRIBE']);
const KATA_MULAI = new Set(['MULAI', 'START', 'SUBSCRIBE']);
const KATA_MENU = new Set(['MENU', '0', 'HALO', 'HAI', 'HALLO', 'HI', 'HELLO', 'P', 'PAGI', 'SIANG', 'SORE', 'MALAM', 'ASSALAMUALAIKUM']);

const tglId = (s) => String(s).slice(0, 10).split('-').reverse().join('-');
const HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const nowMs = () => Date.now();
const waktuMs = (v) => (v ? new Date(String(v).replace(' ', 'T')).getTime() : 0);

/** Antrean proses per nomor (urutan pesan terjaga, tidak balapan state). */
const rantai = new Map();
function berurutan(kunci, fn) {
  const prev = rantai.get(kunci) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  rantai.set(kunci, next.catch(() => {}));
  next.finally(() => {
    if (rantai.get(kunci) === next || rantai.size > 1000) rantai.delete(kunci);
  }).catch(() => {});
  return next;
}

/**
 * Apakah chatbot otomatis aktif (Cloud API / WhatsApp scan QR: saklar konfigurasi; gateway: token
 * webhook terisi). Baileys hanya menyerahkan pesan masuk bila Cloud API nonaktif (wa-baileys.js).
 */
export async function chatbotAktif() {
  const cloud = await cloudAktif();
  if (cloud) return Boolean(cloud.konfigurasi?.chatbot_aktif);
  const qr = await getIntegrasi('WHATSAPP_BAILEYS');
  if (qr.aktif) return Boolean(qr.konfigurasi?.chatbot_aktif);
  const g = await getIntegrasi('WHATSAPP');
  return Boolean(g.aktif && g.rahasia?.webhook_token);
}

// =============================================================================
// KIRIM BALASAN (dicatat di wa_pesan)
// =============================================================================
/**
 * Kirim balasan ke percakapan. `pilihan` → tombol (≤3) / daftar (≤10) bila Cloud API; gateway generik
 * menerima teks bernomor.
 * @param {{ id:number, wa_id:string }} pc
 * @param {string} teks
 * @param {{ pilihan?: { id:string, title:string, description?:string, no?:string }[], label?:string, pengirim?:'BOT'|'PETUGAS', penggunaId?:number|null }} [opt]
 */
export async function kirimKePercakapan(pc, teks, { pilihan = null, label = 'Pilih', pengirim = 'BOT', penggunaId = null } = {}) {
  const cloud = await cloudAktif();
  let wamid = null;
  let status = 'TERKIRIM';
  let error = null;
  const teksPolos = pilihan?.length ? `${teks}\n\n${pilihan.map((p, i) => `${p.no ?? i + 1}. ${p.title}`).join('\n')}` : teks;
  // wa_id tersimpan = E.164 tanpa "+" → beri "+" agar normalisasi ulang tidak ambigu (mis. +81… Jepang).
  const ke = `+${pc.wa_id}`;
  try {
    if (cloud) {
      let body;
      if (pilihan?.length && pilihan.length <= 3) body = bodyTombol(ke, teks, pilihan);
      else if (pilihan?.length) body = bodyDaftar(ke, teks, label, pilihan);
      else body = bodyTeks(ke, teks);
      wamid = (await kirimCloud(cloud, body)).msgId;
    } else {
      await kirimLangsung({ kanal: 'WA', tujuan: ke, isi: teksPolos });
    }
  } catch (err) {
    status = 'GAGAL';
    error = String(err.message).slice(0, 255);
  }
  await query(
    'INSERT INTO wa_pesan (percakapan_id, arah, pengirim, wamid, tipe, isi, status, error, pengguna_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [pc.id, 'KELUAR', pengirim, wamid, pilihan?.length ? 'interactive' : 'text', teksPolos.slice(0, 4096), status, error, penggunaId],
  );
  await query('UPDATE wa_percakapan SET terakhir_keluar_at = NOW() WHERE id = ?', [pc.id]);
  return { ok: status !== 'GAGAL', wamid, error };
}

const kirimMenu = (pc, pembuka = 'Silakan pilih layanan:') =>
  kirimKePercakapan(pc, `${pembuka}\n(Ketik nomor pilihan, MENU untuk kembali, STOP untuk berhenti menerima pemberitahuan.)`, { pilihan: MENU, label: 'Menu layanan' });

// =============================================================================
// IDENTIFIKASI PASIEN
// =============================================================================
/** "31-12-1980", "31/12/1980", "31121980", "1980-12-31" → YYYY-MM-DD (null bila bukan tanggal sah). */
export function uraiTanggalLahir(teks) {
  const s = String(teks ?? '').trim();
  let d;
  let m;
  let y;
  let r = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/.exec(s);
  if (r) [, d, m, y] = r;
  else if ((r = /^(\d{2})(\d{2})(\d{4})$/.exec(s))) [, d, m, y] = r;
  else if ((r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) [, y, m, d] = r;
  else return null;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(dt.getTime()) || formatDate(dt) !== iso || iso > formatDate() || Number(y) < 1900) return null;
  return iso;
}

/**
 * Pasien aktif dengan No. HP = nomor WA ini. Standar simpan E.164 (+62812…); data lama bisa berbentuk
 * 0812…, 62812…, 812…, atau bertanda hubung (0812-3456-7890) — semua variasi dicocokkan.
 */
async function kandidatPasien(wa) {
  const v = variasiTelepon(wa);
  return query(
    'SELECT id, no_rm, tanggal_lahir FROM pasien WHERE no_hp IN (?) AND deleted_at IS NULL AND is_meninggal = 0 AND digabung_ke_id IS NULL LIMIT 20',
    [v],
  );
}

async function setLangkah(pc, langkah, data = null) {
  await query('UPDATE wa_percakapan SET langkah = ?, data = ? WHERE id = ?', [langkah, data ? JSON.stringify(data) : null, pc.id]);
  pc.langkah = langkah;
  pc.data = data;
}

const terverifikasi = (pc) => Boolean(pc.pasien_id && pc.verifikasi_sampai && waktuMs(pc.verifikasi_sampai) > nowMs());

async function gagalVerifikasi(pc) {
  const gagal = Number(pc.gagal_verifikasi ?? 0) + 1;
  if (gagal >= MAKS_GAGAL) {
    await query('UPDATE wa_percakapan SET gagal_verifikasi = 0, kunci_sampai = NOW() + INTERVAL ? MINUTE, langkah = NULL, data = NULL WHERE id = ?', [KUNCI_MENIT, pc.id]);
    return kirimKePercakapan(pc, `Data tidak cocok. Demi keamanan, verifikasi dikunci ${KUNCI_MENIT} menit. Bila perlu bantuan, ketik 5 untuk bicara dengan petugas.`);
  }
  await query('UPDATE wa_percakapan SET gagal_verifikasi = ? WHERE id = ?', [gagal, pc.id]);
  return kirimKePercakapan(pc, `Data tidak cocok dengan data pasien yang terdaftar untuk nomor WhatsApp ini. Sisa percobaan: ${MAKS_GAGAL - gagal}. Ketik tanggal lahir (contoh 31-12-1980) atau MENU untuk batal.`);
}

async function setVerifikasi(pc, pasienId) {
  await query('UPDATE wa_percakapan SET pasien_id = ?, verifikasi_sampai = NOW() + INTERVAL ? MINUTE, gagal_verifikasi = 0, kunci_sampai = NULL WHERE id = ?', [pasienId, VERIF_MENIT, pc.id]);
  pc.pasien_id = pasienId;
  pc.verifikasi_sampai = formatDateTime(new Date(nowMs() + VERIF_MENIT * 60_000));
  await audit({ ip: null, id: null, user: null }, { aksi: 'WA_VERIFIKASI', entitas: 'wa_percakapan', entitasId: pc.id, data: { pasien_id: pasienId } });
}

/** Minta identifikasi lalu lanjut ke `lanjut` setelah berhasil. */
async function mintaVerifikasi(pc, lanjut) {
  if (pc.kunci_sampai && waktuMs(pc.kunci_sampai) > nowMs()) {
    return kirimKePercakapan(pc, `Verifikasi sedang dikunci karena beberapa kali gagal. Coba lagi setelah pukul ${String(pc.kunci_sampai).slice(11, 16)}.`);
  }
  await setLangkah(pc, 'VERIF_TGL', { lanjut });
  return kirimKePercakapan(pc, 'Untuk keamanan data, ketik TANGGAL LAHIR pasien yang terdaftar dengan nomor WhatsApp ini (contoh: 31-12-1980).');
}

// =============================================================================
// FITUR
// =============================================================================
async function cekAntrean(pc) {
  const antrean = await query(
    `SELECT a.id, a.tanggal, a.jenis, a.unit_id, a.nakes_id, a.nomor, a.kode, a.is_prioritas, a.status, u.nama AS unit_nama
       FROM antrean a LEFT JOIN unit u ON u.id = a.unit_id
      WHERE a.tanggal = ? AND a.pasien_id = ? AND a.status IN ('MENUNGGU','DIPANGGIL','DILAYANI') AND a.jenis <> 'FARMASI' ORDER BY a.id`,
    [formatDate(), pc.pasien_id],
  );
  const resep = await query(
    `SELECT r.id, r.no_resep, r.status, r.depo_id, r.racikan, r.waktu_resep, a.kode, d.nama AS depo_nama
       FROM resep r JOIN unit d ON d.id = r.depo_id LEFT JOIN antrean a ON a.id = r.antrean_id
      WHERE r.pasien_id = ? AND r.waktu_resep >= ? AND r.status IN ('DIKIRIM','DITELAAH','DISIAPKAN') AND r.jenis <> 'RAWAT_INAP' ORDER BY r.id`,
    [pc.pasien_id, formatDate()],
  );
  const baris = [];
  for (const a of antrean) {
    if (a.status === 'MENUNGGU') {
      const e = await estimasiAntrean(a);
      baris.push(`• ${a.kode} — ${a.unit_nama ?? 'Pendaftaran'}: ${e.di_depan} antrean di depan Anda, perkiraan ±${e.estimasi_menit} menit.`);
    } else baris.push(`• ${a.kode} — ${a.unit_nama ?? 'Pendaftaran'}: ${a.status === 'DIPANGGIL' ? 'SEDANG DIPANGGIL, segera menuju ruangan' : 'sedang dilayani'}.`);
  }
  for (const r of resep) {
    if (r.status === 'DISIAPKAN') baris.push(`• Obat ${r.kode ?? r.no_resep} (${r.depo_nama}): SIAP DIAMBIL.`);
    else {
      const e = await estimasiResep(r);
      baris.push(`• Obat ${r.kode ?? r.no_resep} (${r.depo_nama}, ${Number(r.racikan) ? 'racikan' : 'non-racikan'}): sedang disiapkan, perkiraan ±${e.estimasi_menit} menit lagi.`);
    }
  }
  await setLangkah(pc, null);
  await audit({ ip: null, id: null, user: null }, { aksi: 'WA_CEK_ANTREAN', entitas: 'wa_percakapan', entitasId: pc.id, data: { pasien_id: pc.pasien_id } });
  return kirimKePercakapan(pc, baris.length ? `Status hari ini:\n${baris.join('\n')}\n\nPerkiraan dihitung dari rata-rata layanan dan dapat berubah. Ketik MENU untuk layanan lain.` : 'Tidak ada antrean aktif atau resep yang sedang diproses hari ini. Ketik MENU untuk layanan lain.');
}

async function daftarBooking(pc) {
  const rows = await query(
    `SELECT b.id, b.kode_booking, b.tanggal, b.nomor_urut, u.nama AS unit_nama, TIME_FORMAT(j.jam_mulai, '%H:%i') AS jam
       FROM portal_booking b JOIN unit u ON u.id = b.unit_id JOIN jadwal_dokter j ON j.id = b.jadwal_id
      WHERE b.pasien_id = ? AND b.status = 'DIPESAN' AND b.tanggal >= CURDATE() ORDER BY b.tanggal, b.id LIMIT 9`,
    [pc.pasien_id],
  );
  if (!rows.length) {
    await setLangkah(pc, null);
    return kirimKePercakapan(pc, 'Tidak ada booking online yang aktif. (Booking pasien JKN melalui aplikasi Mobile JKN dibatalkan di aplikasi tersebut.) Ketik MENU untuk layanan lain.');
  }
  await setLangkah(pc, 'BATAL_PILIH', { ids: rows.map((r) => r.id) });
  return kirimKePercakapan(pc, 'Pilih booking yang akan dibatalkan:', {
    pilihan: rows.map((r, i) => ({ id: `b_${i + 1}`, no: String(i + 1), title: `${tglId(r.tanggal)} ${r.unit_nama}`, description: `${r.kode_booking} · jam ${r.jam} · no. ${r.nomor_urut}` })),
    label: 'Pilih booking',
  });
}

async function daftarPoli(pc) {
  const rows = await query(
    `SELECT DISTINCT u.id, u.nama FROM unit u JOIN jadwal_dokter j ON j.unit_id = u.id AND j.aktif = 1
      WHERE u.jenis = 'POLI' AND u.aktif = 1 AND u.deleted_at IS NULL ORDER BY u.nama LIMIT 10`,
  );
  if (!rows.length) {
    await setLangkah(pc, null);
    return kirimKePercakapan(pc, 'Jadwal praktik belum tersedia. Ketik MENU untuk layanan lain.');
  }
  await setLangkah(pc, 'JADWAL_POLI', { ids: rows.map((r) => r.id) });
  return kirimKePercakapan(pc, 'Pilih poliklinik:', { pilihan: rows.map((r, i) => ({ id: `p_${i + 1}`, no: String(i + 1), title: r.nama })), label: 'Pilih poli' });
}

async function tampilJadwal(pc, unitId) {
  const slots = (await jadwal({ unit_id: unitId })).filter((s) => s.tanggal <= formatDate(new Date(nowMs() + 6 * 86_400_000)));
  await setLangkah(pc, null);
  if (!slots.length) return kirimKePercakapan(pc, 'Tidak ada jadwal praktik 7 hari ke depan untuk poli ini. Ketik MENU untuk layanan lain.');
  const perTgl = new Map();
  for (const s of slots) {
    if (!perTgl.has(s.tanggal)) perTgl.set(s.tanggal, []);
    perTgl.get(s.tanggal).push(`  - ${s.dokter_nama} ${s.jam_mulai}–${s.jam_selesai}`);
  }
  const teks = [...perTgl.entries()].map(([t, b]) => `${HARI[new Date(`${t}T00:00:00`).getDay()]} ${tglId(t)}\n${b.join('\n')}`).join('\n');
  return kirimKePercakapan(pc, `Jadwal ${slots[0].unit_nama} (7 hari):\n${teks}\n\nJadwal dapat berubah. Ketik MENU untuk layanan lain.`);
}

// =============================================================================
// PROSES PESAN MASUK
// =============================================================================
/**
 * @param {{ waId:string, nama?:string|null, wamid?:string|null, tipe?:string, teks?:string|null, pilihanId?:string|null }} m
 * @returns {Promise<{ diproses:boolean, alasan?:string }>}
 */
export function terimaPesan(m) {
  // Pengirim pesan masuk: wa_id internasional (Meta) atau bentuk lokal gateway → E.164 tanpa "+".
  const wa = waIdMasuk(m.waId);
  if (!wa || wa.length < 9 || wa.length > 16) return Promise.resolve({ diproses: false, alasan: 'Nomor tidak valid' });
  return berurutan(wa, () => prosesPesan({ ...m, waId: wa }));
}

async function prosesPesan(m) {
  // 1. Percakapan & dedup pesan (webhook bisa dikirim ulang oleh penyedia).
  await query('INSERT INTO wa_percakapan (wa_id, nama_profil) VALUES (?, ?) ON DUPLICATE KEY UPDATE nama_profil = COALESCE(VALUES(nama_profil), nama_profil)', [m.waId, m.nama ?? null]);
  const pc = await queryOne('SELECT * FROM wa_percakapan WHERE wa_id = ?', [m.waId]);
  const isi = m.teks ?? (m.tipe && m.tipe !== 'text' ? `[${m.tipe}]` : '');
  try {
    await query("INSERT INTO wa_pesan (percakapan_id, arah, pengirim, wamid, tipe, isi, status) VALUES (?, 'MASUK', 'PASIEN', ?, ?, ?, 'DITERIMA')", [pc.id, m.wamid ?? null, String(m.tipe ?? 'text').slice(0, 20), isi.slice(0, 4096)]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return { diproses: false, alasan: 'Pesan sudah diterima' };
    throw err;
  }

  // 2. Jendela layanan 24 jam & batas laju.
  const awal = pc.jendela_mulai && waktuMs(pc.jendela_mulai) > nowMs() - JENDELA_LAJU_MENIT * 60_000;
  const jumlah = awal ? Number(pc.jumlah_jendela) + 1 : 1;
  await query(
    `UPDATE wa_percakapan SET terakhir_masuk_at = NOW(), jumlah_jendela = ?, jendela_mulai = ${awal ? 'jendela_mulai' : 'NOW()'},
            belum_dibaca = IF(status = 'BOT', belum_dibaca, belum_dibaca + 1) WHERE id = ?`,
    [jumlah, pc.id],
  );
  if (jumlah > BATAS_PESAN) {
    if (jumlah === BATAS_PESAN + 1) await kirimKePercakapan(pc, `Terlalu banyak pesan dalam waktu singkat. Mohon tunggu ${JENDELA_LAJU_MENIT} menit.`);
    return { diproses: false, alasan: 'Batas laju' };
  }

  const teks = String(m.teks ?? '').trim();
  const atas = teks.toUpperCase();
  const pilih = m.pilihanId ?? null;

  // 3. Opt-out / opt-in (berlaku di mode apa pun).
  if (KATA_STOP.has(atas)) {
    await catatOptout({ kanal: 'WA', tujuan: `+${m.waId}`, sumber: 'WA_STOP', alasan: 'Balasan STOP via WhatsApp' });
    await kirimKePercakapan(pc, 'Anda tidak akan menerima pesan pemberitahuan lagi dari kami. Ketik MULAI untuk berlangganan kembali.');
    return { diproses: true };
  }
  if (KATA_MULAI.has(atas)) {
    await hapusOptout('WA', `+${m.waId}`);
    await kirimKePercakapan(pc, 'Pemberitahuan WhatsApp diaktifkan kembali untuk nomor ini (tetap mengikuti persetujuan notifikasi di data pasien). Ketik MENU untuk layanan.');
    return { diproses: true };
  }

  // 4. Mode petugas: pesan diteruskan ke inbox.
  if (pc.status === 'DILAYANI_PETUGAS') {
    emitTo('unit:WA-INBOX', 'wa:pesan', { percakapan_id: pc.id });
    return { diproses: true };
  }
  if (pc.status === 'MENUNGGU_PETUGAS') {
    if (atas === '0' || atas === 'MENU' || atas === 'BATAL') {
      await query("UPDATE wa_percakapan SET status = 'BOT', belum_dibaca = 0, langkah = NULL, data = NULL WHERE id = ?", [pc.id]);
      await kirimMenu(pc, 'Permintaan bicara dengan petugas dibatalkan.');
      return { diproses: true };
    }
    emitTo('unit:WA-INBOX', 'wa:pesan', { percakapan_id: pc.id });
    return { diproses: true };
  }

  // 5. Chatbot nonaktif → semua pesan masuk antrean petugas.
  if (!(await chatbotAktif())) {
    await query("UPDATE wa_percakapan SET status = 'MENUNGGU_PETUGAS', belum_dibaca = belum_dibaca + 1 WHERE id = ?", [pc.id]);
    emitTo('unit:WA-INBOX', 'wa:baru', { percakapan_id: pc.id });
    return { diproses: true };
  }

  // 6. Bot. Langkah kedaluwarsa (diam > 30 menit) → mulai dari menu.
  pc.data = typeof pc.data === 'string' ? JSON.parse(pc.data) : pc.data;
  if (pc.langkah && waktuMs(pc.updated_at) < nowMs() - SESI_MENIT * 60_000) await setLangkah(pc, null);
  if (atas === 'MENU' || atas === '0' || (KATA_MENU.has(atas) && !pc.langkah)) {
    const sapa = !pc.langkah && atas !== 'MENU' && atas !== '0';
    await setLangkah(pc, null);
    await kirimMenu(pc, sapa ? 'Halo! Selamat datang di layanan WhatsApp rumah sakit. Silakan pilih layanan:' : undefined);
    return { diproses: true };
  }
  await langkahBot(pc, { teks, atas, pilih });
  return { diproses: true };
}

/** Nomor pilihan dari teks ("2") atau id interaktif ("b_2"). */
const nomorPilihan = (atas, pilih, awalan) => {
  if (pilih && pilih.startsWith(`${awalan}_`)) return Number(pilih.slice(awalan.length + 1));
  return /^\d{1,2}$/.test(atas) ? Number(atas) : null;
};

async function jalankanFitur(pc, fitur) {
  if (fitur === 'm_antrean' || fitur === 'm_batal') {
    if (!terverifikasi(pc)) return mintaVerifikasi(pc, fitur);
    return fitur === 'm_antrean' ? cekAntrean(pc) : daftarBooking(pc);
  }
  if (fitur === 'm_jadwal') return daftarPoli(pc);
  if (fitur === 'm_komplain') {
    if ((await jumlahKomplain24Jam({ waPercakapanId: pc.id })) >= MAKS_KOMPLAIN_HARI) {
      await setLangkah(pc, null);
      return kirimKePercakapan(pc, 'Anda sudah mengirim beberapa pengaduan dalam 24 jam terakhir. Petugas kami akan menindaklanjutinya. Ketik 5 untuk bicara dengan petugas.');
    }
    await setLangkah(pc, 'KOMPLAIN_ISI');
    return kirimKePercakapan(pc, 'Silakan tuliskan pengaduan Anda dalam SATU pesan (minimal 10 karakter): kejadian, tanggal, dan unit layanan. Ketik MENU untuk batal.');
  }
  if (fitur === 'm_petugas') {
    await query("UPDATE wa_percakapan SET status = 'MENUNGGU_PETUGAS', langkah = NULL, data = NULL, belum_dibaca = belum_dibaca + 1 WHERE id = ?", [pc.id]);
    emitTo('unit:WA-INBOX', 'wa:baru', { percakapan_id: pc.id });
    return kirimKePercakapan(pc, 'Permintaan Anda diteruskan ke petugas. Mohon tunggu balasan pada jam layanan. Ketik 0 untuk kembali ke menu otomatis.');
  }
  return kirimMenu(pc, 'Maaf, pilihan tidak dikenali.');
}

async function langkahBot(pc, { teks, atas, pilih }) {
  const d = pc.data ?? {};
  switch (pc.langkah) {
    case 'VERIF_TGL': {
      if (pc.kunci_sampai && waktuMs(pc.kunci_sampai) > nowMs()) return mintaVerifikasi(pc, d.lanjut);
      const tgl = uraiTanggalLahir(teks);
      if (!tgl) return kirimKePercakapan(pc, 'Format tanggal lahir tidak dikenali. Contoh: 31-12-1980. Ketik MENU untuk batal.');
      const cocok = (await kandidatPasien(pc.wa_id)).filter((p) => String(p.tanggal_lahir).slice(0, 10) === tgl);
      if (!cocok.length) return gagalVerifikasi(pc);
      if (cocok.length > 1) {
        await setLangkah(pc, 'VERIF_RM', { lanjut: d.lanjut, ids: cocok.map((p) => p.id) });
        return kirimKePercakapan(pc, 'Nomor ini terdaftar untuk lebih dari satu pasien. Ketik NOMOR REKAM MEDIS (No. RM) pasien yang dimaksud.');
      }
      await setVerifikasi(pc, cocok[0].id);
      return jalankanFitur(pc, d.lanjut);
    }
    case 'VERIF_RM': {
      const rm = teks.replace(/\D/g, '');
      if (!rm) return kirimKePercakapan(pc, 'Ketik No. RM berupa angka, atau MENU untuk batal.');
      const ids = Array.isArray(d.ids) ? d.ids : [];
      // Panjang No. RM mengikuti pengaturan RS (6–10 digit) → cocokkan semua variasi nol di depan.
      const p = ids.length
        ? await queryOne('SELECT id FROM pasien WHERE id IN (?) AND no_rm IN (?) LIMIT 1', [ids, variasiNoRm(rm)])
        : null;
      if (!p) return gagalVerifikasi(pc);
      await setVerifikasi(pc, p.id);
      return jalankanFitur(pc, d.lanjut);
    }
    case 'BATAL_PILIH': {
      const n = nomorPilihan(atas, pilih, 'b');
      const ids = Array.isArray(d.ids) ? d.ids : [];
      if (!n || n < 1 || n > ids.length) return kirimKePercakapan(pc, 'Pilihan tidak valid. Ketik nomor booking pada daftar, atau MENU untuk batal.');
      if (!terverifikasi(pc)) return mintaVerifikasi(pc, 'm_batal');
      const b = await queryOne("SELECT id, kode_booking, tanggal FROM portal_booking WHERE id = ? AND pasien_id = ? AND status = 'DIPESAN'", [ids[n - 1], pc.pasien_id]);
      if (!b) return daftarBooking(pc);
      await setLangkah(pc, 'BATAL_KONFIRM', { id: b.id });
      return kirimKePercakapan(pc, `Batalkan booking ${b.kode_booking} tanggal ${tglId(b.tanggal)}?`, { pilihan: [{ id: 'ya', title: 'YA, batalkan', no: 'YA' }, { id: 'tidak', title: 'TIDAK', no: 'TIDAK' }] });
    }
    case 'BATAL_KONFIRM': {
      if (!terverifikasi(pc)) return mintaVerifikasi(pc, 'm_batal');
      if (pilih === 'ya' || atas === 'YA' || atas === 'Y') {
        const b = await queryOne('SELECT kode_booking FROM portal_booking WHERE id = ? AND pasien_id = ?', [d.id, pc.pasien_id]);
        try {
          await batalBooking(pc.pasien_id, d.id);
        } catch {
          await setLangkah(pc, null);
          return kirimKePercakapan(pc, 'Booking tidak dapat dibatalkan (mungkin sudah check-in atau lewat tanggal). Ketik MENU untuk layanan lain.');
        }
        await audit({ ip: null, id: null, user: null }, { aksi: 'WA_BATAL_BOOKING', entitas: 'portal_booking', entitasId: d.id, data: { pasien_id: pc.pasien_id, kode: b?.kode_booking } });
        await setLangkah(pc, null);
        return kirimKePercakapan(pc, `Booking ${b?.kode_booking ?? ''} berhasil dibatalkan. Ketik MENU untuk layanan lain.`);
      }
      await setLangkah(pc, null);
      return kirimMenu(pc, 'Pembatalan tidak dilanjutkan.');
    }
    case 'JADWAL_POLI': {
      const n = nomorPilihan(atas, pilih, 'p');
      const ids = Array.isArray(d.ids) ? d.ids : [];
      if (!n || n < 1 || n > ids.length) return kirimKePercakapan(pc, 'Pilihan tidak valid. Ketik nomor poli pada daftar, atau MENU untuk batal.');
      return tampilJadwal(pc, ids[n - 1]);
    }
    case 'KOMPLAIN_ISI': {
      if (teks.length < 10) return kirimKePercakapan(pc, 'Pengaduan terlalu singkat (minimal 10 karakter). Tulis ulang, atau ketik MENU untuk batal.');
      const k = await buatKomplain({
        kanal: 'WHATSAPP',
        kategori: 'LAINNYA',
        grading: 'HIJAU',
        pelapor_nama: pc.nama_profil ? `${pc.nama_profil} (WhatsApp)` : 'Pelapor WhatsApp',
        pelapor_kontak: `+${pc.wa_id}`,
        pasien_id: terverifikasi(pc) ? pc.pasien_id : null,
        wa_percakapan_id: pc.id,
        deskripsi: teks.slice(0, 5000),
      });
      await setLangkah(pc, null);
      return kirimKePercakapan(pc, `Pengaduan Anda telah tercatat dengan nomor tiket ${k.no_komplain}. Petugas pengaduan akan menindaklanjuti sesuai standar waktu tanggap. Simpan nomor tiket ini. Ketik MENU untuk layanan lain.`);
    }
    default: {
      const pilihMenu = MENU.find((x) => x.id === pilih || x.no === atas);
      if (pilihMenu) return jalankanFitur(pc, pilihMenu.id);
      return kirimMenu(pc, 'Maaf, kami belum memahami pesan Anda.');
    }
  }
}

/** Kirim pembaruan ke percakapan WA asal (mis. komplain ditanggapi) bila masih dalam jendela 24 jam. */
export async function kabariPercakapan(percakapanId, teks) {
  const pc = await queryOne('SELECT * FROM wa_percakapan WHERE id = ?', [percakapanId]);
  if (!pc || !pc.terakhir_masuk_at || waktuMs(pc.terakhir_masuk_at) < nowMs() - 23 * 3_600_000) return null;
  return kirimKePercakapan(pc, teks);
}

/** Untuk uji otomatis: tunggu semua proses pesan selesai. */
export async function tungguAntreanChatbot() {
  await Promise.all([...rantai.values()]);
}
