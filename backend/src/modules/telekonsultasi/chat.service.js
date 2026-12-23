/**
 * TELEKONSULTASI MODE CHAT — logika sesi chat & pesan (migrasi 820).
 *
 * Alur: pasien memilih poli + dokter (atau "dokter jaga") di portal → sesi CHAT TERJADWAL → persetujuan
 * telemedis → bayar di muka (bila `bayar_di_muka`/`wajib_lunas_sebelum_gabung`; tarif `chat_layanan_tarif`)
 * → ruang chat DIBUKA OTOMATIS (kunjungan RJ cara_masuk TELEKONSULTASI — sama dengan video, sehingga CPPT,
 * diagnosis, e-resep & SATUSEHAT berjalan seperti biasa) → balasan pertama dokter = BERLANGSUNG (batas waktu
 * `chat_durasi_menit` sejak balasan pertama bila mode SEJAK_BALASAN) → dokter menutup (ringkasan) atau
 * tutup otomatis saat batas waktu (pengingat `chat_pengingat_menit` sebelumnya).
 * Eskalasi: dokter dapat mengajak beralih ke VIDEO dalam sesi yang sama (ruang video dibuat; token /tele).
 *
 * Rekam medis: pesan tidak dapat diubah/dihapus (tidak ada endpoint), stempel diterima/dibaca saja yang diisi.
 * Lampiran: tabel `lampiran` entitas 'tele_chat' (entitas_id = sesi_id) di folder privat; TIDAK terdaftar di
 * modul lampiran generik → hanya dapat diunduh lewat endpoint chat yang memeriksa kepesertaan/akses pasien.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { onEvent } from '../../core/events.js';
import { makeUploader, storeFile } from '../../core/files.js';
import { env } from '../../config/env.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { kirimNotifStaf, labelPasien } from '../notif-staf/notif-staf.service.js';
import { kabarDokterChat, kabarSesiChat, nakesOnlineChat, pesertaDiSesi } from '../../realtime/tele-chat.js';
import { tutupRuangTele } from '../../realtime/tele.js';
import { buatNamaRuang, konfigurasiVideo } from './video.js';
import * as S from './sesi.service.js';

export const MAKS_TEKS = 4000;
const STATUS_TIDAK_PRAKTIK = ['CUTI', 'TIDAK_PRAKTIK', 'DINAS_LUAR'];
const PROFESI_DOKTER = "('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI')";
const hariIso = (d) => (d.getDay() === 0 ? 7 : d.getDay());

export const tautanInbox = (sesiId) => `/telekonsultasi/chat?sesi=${Number(sesiId)}`;

/** Bentuk pesan untuk klien (pasien & petugas). */
export function bentukPesan(r) {
  return {
    id: Number(r.id),
    sesi_id: Number(r.sesi_id),
    pengirim: r.pengirim,
    oleh_wali: Boolean(Number(r.oleh_wali)),
    jenis: r.jenis,
    teks: r.teks,
    lampiran: r.lampiran_id ? { id: Number(r.lampiran_id), nama: r.lampiran_nama, mime: r.lampiran_mime, ukuran: Number(r.lampiran_ukuran) } : null,
    klien_id: r.klien_id,
    dikirim_at: r.dikirim_at,
    diterima_at: r.diterima_at,
    dibaca_at: r.dibaca_at,
  };
}

const SELECT_PESAN = `SELECT m.id, m.sesi_id, m.pengirim, m.oleh_wali, m.jenis, m.teks, m.lampiran_id, m.klien_id, m.dikirim_at, m.diterima_at, m.dibaca_at,
       l.nama_asli AS lampiran_nama, l.mime AS lampiran_mime, l.ukuran AS lampiran_ukuran
  FROM tele_chat_pesan m LEFT JOIN lampiran l ON l.id = m.lampiran_id`;

export async function getSesiChat(id) {
  const s = await S.getSesi(id);
  if (s.jenis !== 'CHAT') throw NotFound('Sesi chat');
  return s;
}

/** Riwayat pesan (urut lama → baru), halaman mundur `sebelum` id. */
export async function daftarPesan(sesiId, { sebelum = null, limit = 40 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 40, 1), 2000);
  const params = [sesiId];
  let w = '';
  if (Number(sebelum) > 0) {
    w = ' AND m.id < ?';
    params.push(Number(sebelum));
  }
  const rows = await query(`${SELECT_PESAN} WHERE m.sesi_id = ?${w} ORDER BY m.id DESC LIMIT ${n + 1}`, params);
  const ada_lagi = rows.length > n;
  return { items: rows.slice(0, n).reverse().map(bentukPesan), ada_lagi };
}

// =============================================================================
// DOKTER TERSEDIA & PEMBUATAN SESI
// =============================================================================

/**
 * Dokter yang dapat dipilih untuk chat di poli `unitId` SAAT INI: jadwal praktik poli tsb hari ini yang sedang
 * berjalan (tidak cuti/dinas luar) — atau semua jadwal poli bila `abaikan_jadwal` — ditambah dokter jaga chat.
 * Sertakan jumlah chat aktif, kapasitas & status online (membuka aplikasi chat).
 */
export async function dokterTersedia(unitId, cfg) {
  const kini = new Date();
  const params = [Number(unitId)];
  let jadwalSql = '';
  if (!cfg.abaikan_jadwal) {
    jadwalSql = ' AND j.hari = ? AND j.jam_mulai <= CURTIME() AND j.jam_selesai > CURTIME()';
    params.push(hariIso(kini));
  }
  const terjadwal = await query(
    `SELECT DISTINCT n.id, ${NAMA_NAKES_SQL('n')} AS nama, n.spesialisasi
       FROM jadwal_dokter j JOIN nakes n ON n.id = j.nakes_id AND n.aktif = 1 AND n.deleted_at IS NULL AND n.profesi IN ${PROFESI_DOKTER}
      WHERE j.aktif = 1 AND j.unit_id = ?${jadwalSql}
        AND NOT EXISTS (SELECT 1 FROM dokter_kehadiran dk WHERE dk.nakes_id = n.id AND dk.tanggal = CURDATE() AND dk.unit_id IN (0, j.unit_id) AND dk.status IN (?))`,
    [...params, STATUS_TIDAK_PRAKTIK],
  );
  const jaga = cfg.chat_dokter_jaga_ids.length
    ? await query(`SELECT n.id, ${NAMA_NAKES_SQL('n')} AS nama, n.spesialisasi FROM nakes n WHERE n.id IN (?) AND n.aktif = 1 AND n.deleted_at IS NULL AND n.profesi IN ${PROFESI_DOKTER}`, [cfg.chat_dokter_jaga_ids])
    : [];
  const peta = new Map();
  for (const d of terjadwal) peta.set(Number(d.id), { id: Number(d.id), nama: d.nama, spesialisasi: d.spesialisasi, jaga: false });
  for (const d of jaga) if (!peta.has(Number(d.id))) peta.set(Number(d.id), { id: Number(d.id), nama: d.nama, spesialisasi: d.spesialisasi, jaga: true });
  if (!peta.size) return [];
  const aktif = await query("SELECT nakes_id, COUNT(*) AS n FROM tele_sesi WHERE jenis = 'CHAT' AND status IN ('DIBUKA','BERLANGSUNG') AND nakes_id IN (?) GROUP BY nakes_id", [[...peta.keys()]]);
  const nAktif = new Map(aktif.map((r) => [Number(r.nakes_id), Number(r.n)]));
  const online = await nakesOnlineChat();
  return [...peta.values()]
    .map((d) => ({ ...d, chat_aktif: nAktif.get(d.id) ?? 0, penuh: (nAktif.get(d.id) ?? 0) >= cfg.chat_maks_aktif_per_dokter, online: online.has(d.id) }))
    .sort((a, b) => Number(b.online) - Number(a.online) || a.chat_aktif - b.chat_aktif || String(a.nama).localeCompare(String(b.nama)));
}

/** Sesi chat baru dari portal (TERJADWAL — dibuka otomatis setelah persetujuan & pembayaran). */
export async function buatSesiChat(pasienId, b, cfg) {
  if (!cfg.aktif || !cfg.chat_aktif) throw new AppError(409, 'CHAT_NONAKTIF', 'Layanan chat dokter belum tersedia');
  const p = await queryOne('SELECT id, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasienId]);
  if (!p) throw NotFound('Pasien');
  if (p.is_meninggal) throw Conflict('Pasien tercatat sudah meninggal dunia');
  const berjalan = await queryOne("SELECT no_sesi FROM tele_sesi WHERE pasien_id = ? AND jenis = 'CHAT' AND status IN ('TERJADWAL','DIBUKA','BERLANGSUNG') LIMIT 1", [pasienId]);
  if (berjalan) throw new AppError(409, 'CHAT_BERJALAN', `Anda masih memiliki sesi chat ${berjalan.no_sesi} yang belum selesai`);
  const tersedia = await dokterTersedia(b.unit_id, cfg);
  let dokter;
  if (b.nakes_id) {
    dokter = tersedia.find((d) => d.id === Number(b.nakes_id));
    if (!dokter) throw ValidationError({ nakes_id: 'Dokter tidak tersedia untuk chat saat ini — pilih dokter lain atau dokter jaga' });
    if (dokter.penuh) throw ValidationError({ nakes_id: 'Dokter sedang melayani banyak pasien — pilih dokter lain atau dokter jaga' });
  } else {
    dokter = tersedia.find((d) => !d.penuh);
    if (!dokter) throw new AppError(409, 'DOKTER_TIDAK_ADA', 'Belum ada dokter yang tersedia untuk chat saat ini. Coba beberapa saat lagi.');
  }
  return transaction(async (conn) => {
    await S.validasiPelayanan(conn, { unit_id: b.unit_id, nakes_id: dokter.id, penjamin_id: b.penjamin_id }, cfg);
    const no = await nextDailyNo(conn, 'TK');
    const r = await query(
      `INSERT INTO tele_sesi (no_sesi, jenis, pasien_id, unit_id, nakes_id, penjamin_id, jadwal_mulai, jadwal_selesai, keluhan)
       VALUES (?, 'CHAT', ?, ?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? MINUTE), ?)`,
      [no, pasienId, b.unit_id, dokter.id, b.penjamin_id, cfg.chat_durasi_menit, b.keluhan ?? null],
      conn,
    );
    await S.logSesi(r.insertId, 'DIBUAT', { pelaku: 'PASIEN', catatan: `Chat dokter${b.nakes_id ? '' : ' (dokter jaga)'}` }, conn);
    return r.insertId;
  });
}

// =============================================================================
// BUKA / MULAI / SELESAI
// =============================================================================

/** Syarat chat dibuka: persetujuan telemedis + (bila RS mewajibkan) tagihan lunas. */
export async function siapDibuka(s, cfg) {
  if (s.jenis !== 'CHAT' || s.status !== 'TERJADWAL' || !s.persetujuan_at) return false;
  if (!S.chatWajibBayar(cfg)) return true;
  const t = await S.tagihanSesi(s.kunjungan_id);
  return t?.status === 'LUNAS';
}

/** Pesan sistem (status, pengingat). */
async function pesanSistem(s, teks) {
  const r = await query("INSERT INTO tele_chat_pesan (sesi_id, pengirim, jenis, teks) VALUES (?, 'SISTEM', 'SISTEM', ?)", [s.id, String(teks).slice(0, MAKS_TEKS)]);
  const row = await queryOne(`${SELECT_PESAN} WHERE m.id = ?`, [r.insertId]);
  const p = bentukPesan(row);
  kabarSesiChat(s.id, 'chat:pesan', p);
  kabarDokterChat(s.nakes_id, 'chat:inbox', { sesi_id: Number(s.id), pesan: p });
  return p;
}

function kabarStatus(s, status, ekstra = {}) {
  kabarSesiChat(s.id, 'chat:status', { sesi_id: Number(s.id), status, ...ekstra });
  kabarDokterChat(s.nakes_id, 'chat:inbox', { sesi_id: Number(s.id), status });
}

/**
 * Buka ruang chat (atomik, idempoten): kunjungan RJ telekonsultasi terbentuk, keluhan awal menjadi pesan
 * pertama pasien, dokter diberi notifikasi. Syarat persetujuan & pembayaran selalu berlaku (juga bila dibuka petugas).
 */
export async function bukaChat(s, cfg, { penggunaId = null } = {}) {
  if (s.jenis !== 'CHAT') throw Conflict('Bukan sesi chat');
  if (s.status === 'DIBUKA' || s.status === 'BERLANGSUNG') return s;
  if (s.status !== 'TERJADWAL') throw Conflict(`Sesi berstatus ${s.status} tidak dapat dibuka`);
  if (!s.persetujuan_at) throw new AppError(409, 'BELUM_PERSETUJUAN', 'Pasien belum memberikan persetujuan telemedis');
  if (!(await siapDibuka(s, cfg))) throw new AppError(409, 'BELUM_LUNAS', 'Pembayaran konsultasi chat belum lunas');
  const klaim = await query("UPDATE tele_sesi SET status = 'DIBUKA', dibuka_at = NOW(), dibuka_by = ? WHERE id = ? AND status = 'TERJADWAL'", [penggunaId, s.id]);
  if (!klaim.affectedRows) return S.getSesi(s.id);
  try {
    // Data segar: kunjungan mungkin sudah dibuat saat tagihan bayar di muka diterbitkan.
    const segar = await S.getSesi(s.id);
    await S.pastikanKunjungan(segar, penggunaId ?? segar.created_by ?? null);
  } catch (err) {
    await query("UPDATE tele_sesi SET status = 'TERJADWAL', dibuka_at = NULL, dibuka_by = NULL WHERE id = ? AND status = 'DIBUKA'", [s.id]);
    throw err;
  }
  await S.logSesi(s.id, 'CHAT_DIBUKA', { pelaku: penggunaId ? 'PETUGAS' : 'SISTEM', penggunaId });
  const baru = await S.getSesi(s.id);
  await pesanSistem(baru, 'Sesi chat dimulai. Dokter akan segera membalas. Dalam keadaan gawat darurat, segera ke IGD rumah sakit terdekat — jangan menunggu balasan chat.');
  if (baru.keluhan) {
    const r = await query("INSERT INTO tele_chat_pesan (sesi_id, pengirim, jenis, teks, klien_id) VALUES (?, 'PASIEN', 'TEKS', ?, 'keluhan-awal')", [baru.id, `Keluhan: ${baru.keluhan}`]).catch(() => null);
    if (r?.insertId) kabarSesiChat(baru.id, 'chat:pesan', bentukPesan(await queryOne(`${SELECT_PESAN} WHERE m.id = ?`, [r.insertId])));
  }
  kabarStatus(baru, 'DIBUKA');
  const p = await queryOne('SELECT nama AS pasien_nama, no_rm, is_rahasia FROM pasien WHERE id = ?', [baru.pasien_id]);
  void kirimNotifStaf({
    jenis: 'TELE_CHAT_BARU',
    tingkat: 'PENTING',
    judul: 'Chat telekonsultasi baru menunggu balasan',
    pesan: `${labelPasien(p)} · ${baru.unit_nama}`,
    tautan: tautanInbox(baru.id),
    nakesIds: [baru.nakes_id],
    kunci: `tele-chat:${baru.id}:baru`,
    entitas: 'tele_sesi',
    entitasId: baru.id,
  });
  return baru;
}

/** Buka bila sudah memenuhi syarat (dipanggil saat pasien memantau, setelah persetujuan, pembayaran & pekerja). */
export async function bukaJikaSiap(s, cfg) {
  try {
    if (await siapDibuka(s, cfg)) return await bukaChat(s, cfg);
  } catch (err) {
    console.warn(`[tele-chat] gagal membuka sesi ${s.no_sesi}: ${err.message}`);
  }
  return s;
}

/** Balasan pertama dokter → BERLANGSUNG (+ batas waktu bila mode SEJAK_BALASAN). */
async function mulaiChat(s, cfg) {
  const batas = cfg.chat_mode_durasi === 'SEJAK_BALASAN';
  const r = await query(
    `UPDATE tele_sesi SET status = 'BERLANGSUNG', mulai_at = NOW(), chat_balas_at = NOW(),
            chat_batas_at = ${batas ? 'DATE_ADD(NOW(), INTERVAL ? MINUTE)' : 'NULL'}
      WHERE id = ? AND status = 'DIBUKA'`,
    batas ? [cfg.chat_durasi_menit, s.id] : [s.id],
  );
  if (!r.affectedRows) return;
  await S.logSesi(s.id, 'CHAT_BALASAN_PERTAMA', { pelaku: 'PETUGAS' });
  const row = await queryOne('SELECT chat_batas_at FROM tele_sesi WHERE id = ?', [s.id]);
  kabarStatus(s, 'BERLANGSUNG', { batas_at: row?.chat_batas_at ?? null });
}

/**
 * Tutup sesi chat (dokter / sistem). Ringkasan dokter dikirim sebagai pesan sistem & disimpan.
 * @param {{ oleh:'DOKTER'|'SISTEM', penggunaId?:number|null, ringkasan?:string|null }} o
 */
export async function selesaiChat(s, { oleh, penggunaId = null, ringkasan = null }) {
  if (!['DIBUKA', 'BERLANGSUNG'].includes(s.status)) throw Conflict(`Sesi berstatus ${s.status} tidak dapat diselesaikan`);
  const ring = ringkasan ? String(ringkasan).trim().slice(0, 4000) || null : null;
  const r = await query(
    `UPDATE tele_sesi SET status = 'SELESAI', selesai_at = NOW(), mulai_at = COALESCE(mulai_at, dibuka_at),
            durasi_detik = TIMESTAMPDIFF(SECOND, COALESCE(mulai_at, dibuka_at), NOW()), ruang = NULL, ringkasan = COALESCE(?, ringkasan)
      WHERE id = ? AND status IN ('DIBUKA','BERLANGSUNG')`,
    [ring, s.id],
  );
  if (!r.affectedRows) throw Conflict('Status sesi berubah, muat ulang');
  await S.logSesi(s.id, oleh === 'SISTEM' ? 'CHAT_TUTUP_OTOMATIS' : 'SELESAI', { pelaku: oleh === 'SISTEM' ? 'SISTEM' : 'PETUGAS', penggunaId, catatan: ring ? 'Dengan ringkasan' : null });
  await pesanSistem(s, `${oleh === 'SISTEM' ? 'Sesi chat berakhir otomatis karena batas waktu konsultasi telah habis.' : 'Dokter telah mengakhiri sesi chat.'}${ring ? `\n\nRingkasan dokter:\n${ring}` : ''}\n\nRiwayat chat tetap dapat dibaca. Resep & hasil konsultasi tercatat di rekam medis rumah sakit.`);
  tutupRuangTele(s.id, 'SELESAI'); // panggilan video eskalasi (bila ada) ikut diakhiri
  kabarStatus(s, 'SELESAI');
  return S.getSesi(s.id);
}

/** Batal/tidak hadir (dari sesi.service) → kabari peserta chat. */
export function kabarAkhirChat(s, status) {
  if (s?.jenis === 'CHAT') kabarStatus(s, status);
}

// =============================================================================
// PESAN
// =============================================================================

const terakhirNotif = new Map(); // sesiId → ms (dedupe notifikasi pesan baru per sesi, per instans)
const JEDA_NOTIF_MS = 5 * 60_000;

async function notifPesanPasien(s) {
  if (await pesertaDiSesi(s.id, 'DOKTER')) return; // dokter sedang membuka chat ini
  const t = terakhirNotif.get(s.id) ?? 0;
  if (Date.now() - t < JEDA_NOTIF_MS) return;
  terakhirNotif.set(s.id, Date.now());
  if (terakhirNotif.size > 5000) terakhirNotif.clear();
  const p = await queryOne('SELECT nama AS pasien_nama, no_rm, is_rahasia FROM pasien WHERE id = ?', [s.pasien_id]);
  // Isi pesan TIDAK ditampilkan di lonceng (lonceng tidak melewati pemeriksaan akses rekam medis).
  void kirimNotifStaf({
    jenis: 'TELE_CHAT_PESAN',
    tingkat: 'INFO',
    judul: 'Pesan baru di chat telekonsultasi',
    pesan: `${labelPasien(p)} · ${s.no_sesi}`,
    tautan: tautanInbox(s.id),
    nakesIds: [s.nakes_id],
    kunci: `tele-chat:${s.id}:pesan:${Math.floor(Date.now() / JEDA_NOTIF_MS)}`,
    entitas: 'tele_sesi',
    entitasId: s.id,
  });
}

/**
 * Simpan & siarkan pesan. Idempoten per `klienId` (kirim ulang setelah jaringan putus tidak menggandakan).
 * @param {object} s sesi
 * @param {{ pengirim:'PASIEN'|'DOKTER', teks?:string|null, klienId?:string|null, penggunaId?:number|null, wali?:boolean, lampiran?:{id:number, mime:string}|null }} o
 */
export async function kirimPesan(s, { pengirim, teks = null, klienId = null, penggunaId = null, wali = false, lampiran = null }, cfg) {
  if (s.jenis !== 'CHAT') throw Conflict('Bukan sesi chat');
  if (!['DIBUKA', 'BERLANGSUNG'].includes(s.status)) {
    throw Conflict(s.status === 'TERJADWAL' ? 'Ruang chat belum dibuka' : 'Sesi chat sudah berakhir — pesan tidak dapat dikirim');
  }
  const isi = teks == null ? null : String(teks).replace(/\r\n/g, '\n').trim().slice(0, MAKS_TEKS) || null;
  if (!isi && !lampiran) throw ValidationError({ teks: 'Pesan kosong' });
  const kid = klienId && /^[A-Za-z0-9_-]{6,40}$/.test(klienId) ? klienId : null;
  if (kid) {
    const ada = await queryOne(`${SELECT_PESAN} WHERE m.sesi_id = ? AND m.pengirim = ? AND m.klien_id = ?`, [s.id, pengirim, kid]);
    if (ada) return bentukPesan(ada);
  }
  const jenis = lampiran ? (lampiran.mime === 'application/pdf' ? 'DOKUMEN' : 'GAMBAR') : 'TEKS';
  let id;
  try {
    const r = await query(
      'INSERT INTO tele_chat_pesan (sesi_id, pengirim, oleh_wali, pengguna_id, jenis, teks, lampiran_id, klien_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [s.id, pengirim, wali ? 1 : 0, penggunaId, jenis, isi, lampiran?.id ?? null, kid],
    );
    id = r.insertId;
  } catch (err) {
    if (err?.code === 'ER_DUP_ENTRY' && kid) return bentukPesan(await queryOne(`${SELECT_PESAN} WHERE m.sesi_id = ? AND m.pengirim = ? AND m.klien_id = ?`, [s.id, pengirim, kid]));
    throw err;
  }
  const p = bentukPesan(await queryOne(`${SELECT_PESAN} WHERE m.id = ?`, [id]));
  kabarSesiChat(s.id, 'chat:pesan', p);
  kabarDokterChat(s.nakes_id, 'chat:inbox', { sesi_id: Number(s.id), pesan: p });
  if (pengirim === 'DOKTER' && s.status === 'DIBUKA') await mulaiChat(s, cfg);
  if (pengirim === 'PASIEN') void notifPesanPasien(s).catch(() => {});
  return p;
}

/** Unggah lampiran chat (MIME & ukuran sudah disaring multer; isi dicek magic bytes oleh storeFile). */
export async function kirimLampiran(s, { file, pengirim, penggunaId = null, klienId = null, teks = null, wali = false }, cfg) {
  if (!file) throw ValidationError({ file: 'File wajib diunggah' });
  if (!['DIBUKA', 'BERLANGSUNG'].includes(s.status)) throw Conflict('Sesi chat tidak aktif — lampiran tidak dapat dikirim');
  const grup = file.mimetype === 'application/pdf' ? 'pdf' : 'image';
  if (!cfg.chat_lampiran_tipe.includes(grup)) throw ValidationError({ file: `Jenis lampiran ini tidak diizinkan (diizinkan: ${cfg.chat_lampiran_tipe.map((t) => (t === 'image' ? 'gambar' : 'PDF')).join(', ')})` });
  if (file.size > cfg.chat_lampiran_maks_mb * 1024 * 1024) throw ValidationError({ file: `Ukuran lampiran maksimal ${cfg.chat_lampiran_maks_mb} MB` });
  const kid = klienId && /^[A-Za-z0-9_-]{6,40}$/.test(klienId) ? klienId : null;
  if (kid) {
    const ada = await queryOne(`${SELECT_PESAN} WHERE m.sesi_id = ? AND m.pengirim = ? AND m.klien_id = ?`, [s.id, pengirim, kid]);
    if (ada) return bentukPesan(ada);
  }
  const lamp = await storeFile({ file, entitas: 'tele_chat', entitasId: s.id, userId: penggunaId, keterangan: `Chat ${s.no_sesi} · ${pengirim}${wali ? ' (wali)' : ''}` });
  return kirimPesan(s, { pengirim, teks, klienId: kid, penggunaId, wali, lampiran: { id: lamp.id, mime: lamp.mime } }, cfg);
}

/** Multer per permintaan: jenis & ukuran mengikuti Pengaturan Telekonsultasi (dibatasi UPLOAD_MAX_MB server). */
export function unggahChat(req, res, next) {
  S.pengaturanTele()
    .then((cfg) => {
      const maks = Math.min(cfg.chat_lampiran_maks_mb, env.UPLOAD_MAX_MB);
      makeUploader(cfg.chat_lampiran_tipe, maks)(req, res, (e) => next(e?.code === 'LIMIT_FILE_SIZE' ? ValidationError({ file: `Ukuran lampiran maksimal ${maks} MB` }) : e));
    })
    .catch(next);
}

/** Lampiran milik sesi (untuk unduhan berotorisasi). */
export async function lampiranSesi(sesiId, lampiranId) {
  const row = await queryOne(
    "SELECT l.* FROM lampiran l JOIN tele_chat_pesan m ON m.lampiran_id = l.id AND m.sesi_id = ? WHERE l.id = ? AND l.entitas = 'tele_chat' AND l.entitas_id = ? AND l.deleted_at IS NULL LIMIT 1",
    [sesiId, lampiranId, sesiId],
  );
  if (!row) throw NotFound('Lampiran');
  return row;
}

/**
 * Stempel diterima/dibaca atas pesan LAWAN bicara sampai id tertentu → siarkan agar centang pengirim berubah.
 * @param {'PASIEN'|'DOKTER'} pembaca
 */
export async function tandaiPesan(sesiId, pembaca, jenis, sampaiId) {
  const milik = pembaca === 'PASIEN' ? 'DOKTER' : 'PASIEN';
  const set = jenis === 'dibaca' ? 'diterima_at = COALESCE(diterima_at, NOW(3)), dibaca_at = NOW(3)' : 'diterima_at = NOW(3)';
  const kolom = jenis === 'dibaca' ? 'dibaca_at' : 'diterima_at';
  const r = await query(`UPDATE tele_chat_pesan SET ${set} WHERE sesi_id = ? AND pengirim = ? AND id <= ? AND ${kolom} IS NULL`, [sesiId, milik, sampaiId]);
  if (r.affectedRows) {
    const at = new Date().toISOString();
    kabarSesiChat(sesiId, 'chat:tanda', { sesi_id: Number(sesiId), pengirim: milik, jenis, sampai_id: Number(sampaiId), at });
    if (pembaca === 'DOKTER') {
      const s = await queryOne('SELECT nakes_id FROM tele_sesi WHERE id = ?', [sesiId]);
      kabarDokterChat(s?.nakes_id, 'chat:inbox', { sesi_id: Number(sesiId), dibaca: true });
    }
  }
  return Number(r.affectedRows ?? 0);
}

/** Jumlah pesan dokter yang belum dibaca pasien (badge portal). */
export async function belumDibacaPasien(pasienId) {
  const r = await queryOne(
    "SELECT COUNT(*) AS n FROM tele_chat_pesan m JOIN tele_sesi s ON s.id = m.sesi_id WHERE s.pasien_id = ? AND s.jenis = 'CHAT' AND m.pengirim IN ('DOKTER') AND m.dibaca_at IS NULL",
    [pasienId],
  );
  return Number(r?.n ?? 0);
}

// =============================================================================
// ESKALASI KE VIDEO
// =============================================================================

/** Dokter mengajak beralih ke video: ruang video dibuat (sekali), pasien diberi tahu. */
export async function ajakVideo(s, user, cfg) {
  if (!['DIBUKA', 'BERLANGSUNG'].includes(s.status)) throw Conflict('Sesi chat tidak aktif');
  const row = await queryOne('SELECT ruang FROM tele_sesi WHERE id = ?', [s.id]);
  if (!row?.ruang) {
    const video = await konfigurasiVideo();
    await query('UPDATE tele_sesi SET ruang = ? WHERE id = ? AND ruang IS NULL', [buatNamaRuang(video.aktif ? video.konfigurasi?.awalan_ruang : null), s.id]);
  }
  if (s.status === 'DIBUKA') await mulaiChat(s, cfg);
  const baru = await S.getSesi(s.id);
  const tautan = await S.tautanGabung(baru, { peran: 'DOKTER', nama: baru.dokter_nama, penggunaId: user.id });
  await S.logSesi(s.id, 'CHAT_AJAK_VIDEO', { penggunaId: user.id });
  await pesanSistem(baru, 'Dokter mengajak Anda beralih ke panggilan video. Ketuk "Gabung video" untuk tersambung.');
  kabarSesiChat(s.id, 'chat:video', { sesi_id: Number(s.id) });
  return { sesi: baru, tautan };
}

// =============================================================================
// KOTAK MASUK DOKTER & TRANSKRIP RME
// =============================================================================

/**
 * Kotak masuk chat. `nakesId` = hanya chat dokter tsb (null = semua, untuk pengelola).
 * @param {{ nakesId:number|null, mode:'aktif'|'selesai', unitIds?:number[]|null }} o
 */
export async function kotakMasuk({ nakesId, mode, unitIds = null }) {
  const where = ["s.jenis = 'CHAT'"];
  const params = [];
  if (mode === 'selesai') where.push("s.status IN ('SELESAI','BATAL','TIDAK_HADIR') AND s.updated_at >= DATE_SUB(NOW(), INTERVAL 14 DAY)");
  else where.push("s.status IN ('TERJADWAL','DIBUKA','BERLANGSUNG')");
  if (nakesId != null) {
    where.push('s.nakes_id = ?');
    params.push(nakesId);
  } else {
    where.push('p.is_rahasia = 0');
  }
  if (unitIds) {
    where.push('s.unit_id IN (?)');
    params.push(unitIds);
  }
  return query(
    `SELECT s.id, s.no_sesi, s.status, s.pasien_id, p.nama AS pasien_nama, p.no_rm, p.jenis_kelamin, p.tanggal_lahir, s.unit_id, u.nama AS unit_nama,
            s.nakes_id, ${NAMA_NAKES_SQL('n')} AS dokter_nama, s.keluhan, s.kunjungan_id, s.persetujuan_at, s.dibuka_at, s.mulai_at, s.chat_batas_at, s.selesai_at, s.created_at,
            (SELECT COUNT(*) FROM tele_chat_pesan x WHERE x.sesi_id = s.id AND x.pengirim = 'PASIEN' AND x.dibaca_at IS NULL) AS belum_dibaca,
            (SELECT MIN(x.dikirim_at) FROM tele_chat_pesan x WHERE x.sesi_id = s.id AND x.pengirim = 'PASIEN'
                AND x.id > COALESCE((SELECT MAX(d.id) FROM tele_chat_pesan d WHERE d.sesi_id = s.id AND d.pengirim = 'DOKTER'), 0)) AS menunggu_sejak,
            lm.id AS akhir_id, lm.pengirim AS akhir_pengirim, lm.jenis AS akhir_jenis, LEFT(lm.teks, 120) AS akhir_teks, lm.dikirim_at AS akhir_at
       FROM tele_sesi s JOIN pasien p ON p.id = s.pasien_id JOIN unit u ON u.id = s.unit_id JOIN nakes n ON n.id = s.nakes_id
       LEFT JOIN tele_chat_pesan lm ON lm.id = (SELECT MAX(y.id) FROM tele_chat_pesan y WHERE y.sesi_id = s.id)
      WHERE ${where.join(' AND ')}
      ORDER BY FIELD(s.status, 'DIBUKA', 'BERLANGSUNG', 'TERJADWAL'), COALESCE(lm.dikirim_at, s.created_at) DESC
      LIMIT 200`,
    params,
  );
}

/** Semua sesi telekonsultasi sebuah kunjungan + transkrip chat (untuk RME & cetak). */
export async function transkripKunjungan(kunjunganId) {
  const sesi = await query(`${S.SELECT_SESI} WHERE s.kunjungan_id = ? ORDER BY s.id`, [kunjunganId]);
  const hasil = [];
  for (const s of sesi) {
    const pesan = s.jenis === 'CHAT' ? (await daftarPesan(s.id, { limit: 2000 })).items : [];
    hasil.push({
      id: s.id, no_sesi: s.no_sesi, jenis: s.jenis, status: s.status, dokter_nama: s.dokter_nama, unit_nama: s.unit_nama, keluhan: s.keluhan,
      persetujuan_at: s.persetujuan_at, persetujuan_versi: s.persetujuan_versi, persetujuan_wali: s.persetujuan_wali,
      dibuka_at: s.dibuka_at, mulai_at: s.mulai_at, selesai_at: s.selesai_at, durasi_detik: s.durasi_detik, ringkasan: s.ringkasan,
      pesan, lampiran: pesan.filter((m) => m.lampiran).map((m) => ({ ...m.lampiran, pengirim: m.pengirim, dikirim_at: m.dikirim_at })),
    });
  }
  return hasil;
}

// =============================================================================
// TEMPLATE BALASAN CEPAT
// =============================================================================
export async function daftarTemplate(penggunaId) {
  return query('SELECT id, pengguna_id, judul, teks, urutan FROM tele_chat_template WHERE deleted_at IS NULL AND (pengguna_id IS NULL OR pengguna_id = ?) ORDER BY pengguna_id IS NULL, urutan, id', [penggunaId]);
}

// =============================================================================
// PEKERJA BERKALA (buka otomatis, pengingat, tutup otomatis)
// =============================================================================
export async function prosesChat() {
  const cfg = await S.pengaturanTele();
  const hasil = { dibuka: 0, diingatkan: 0, pengingat: 0, ditutup: 0 };
  // 1. Buka otomatis sesi yang sudah setuju & lunas (pembayaran online diproses di luar alur portal).
  for (const r of await query("SELECT id FROM tele_sesi WHERE jenis = 'CHAT' AND status = 'TERJADWAL' AND persetujuan_at IS NOT NULL AND jadwal_mulai >= CURDATE() LIMIT 50")) {
    const s = await S.getSesi(r.id);
    if ((await bukaJikaSiap(s, cfg)).status === 'DIBUKA') hasil.dibuka += 1;
  }
  // 2. Dokter belum membalas → notifikasi PENTING (sekali).
  if (cfg.chat_ingatkan_dokter_menit > 0) {
    const rows = await query(
      `SELECT s.id, s.no_sesi, s.nakes_id, s.pasien_id FROM tele_sesi s WHERE s.jenis = 'CHAT' AND s.status = 'DIBUKA' AND s.chat_dokter_diingatkan_at IS NULL
          AND s.dibuka_at <= DATE_SUB(NOW(), INTERVAL ? MINUTE) LIMIT 100`,
      [cfg.chat_ingatkan_dokter_menit],
    );
    for (const s of rows) {
      const k = await query('UPDATE tele_sesi SET chat_dokter_diingatkan_at = NOW() WHERE id = ? AND chat_dokter_diingatkan_at IS NULL', [s.id]);
      if (!k.affectedRows) continue;
      const p = await queryOne('SELECT nama AS pasien_nama, no_rm, is_rahasia FROM pasien WHERE id = ?', [s.pasien_id]);
      await kirimNotifStaf({ jenis: 'TELE_CHAT_MENUNGGU', tingkat: 'PENTING', judul: `Pasien menunggu balasan chat > ${cfg.chat_ingatkan_dokter_menit} menit`, pesan: `${labelPasien(p)} · ${s.no_sesi}`, tautan: tautanInbox(s.id), nakesIds: [s.nakes_id], kunci: `tele-chat:${s.id}:menunggu`, entitas: 'tele_sesi', entitasId: s.id });
      hasil.diingatkan += 1;
    }
  }
  // 3. Pengingat sesi hampir berakhir.
  if (cfg.chat_pengingat_menit > 0) {
    const rows = await query(
      `SELECT id FROM tele_sesi WHERE jenis = 'CHAT' AND status = 'BERLANGSUNG' AND chat_batas_at IS NOT NULL AND chat_pengingat_at IS NULL
          AND chat_batas_at > NOW() AND chat_batas_at <= DATE_ADD(NOW(), INTERVAL ? MINUTE) LIMIT 100`,
      [cfg.chat_pengingat_menit],
    );
    for (const r of rows) {
      const k = await query('UPDATE tele_sesi SET chat_pengingat_at = NOW() WHERE id = ? AND chat_pengingat_at IS NULL', [r.id]);
      if (!k.affectedRows) continue;
      const s = await S.getSesi(r.id);
      await pesanSistem(s, `Sesi chat akan berakhir dalam ±${cfg.chat_pengingat_menit} menit${cfg.chat_tutup_otomatis ? ' dan ditutup otomatis' : ''}.`);
      hasil.pengingat += 1;
    }
  }
  // 4. Tutup otomatis saat batas waktu.
  if (cfg.chat_tutup_otomatis) {
    for (const r of await query("SELECT id FROM tele_sesi WHERE jenis = 'CHAT' AND status = 'BERLANGSUNG' AND chat_batas_at IS NOT NULL AND chat_batas_at <= NOW() LIMIT 100")) {
      try {
        await selesaiChat(await S.getSesi(r.id), { oleh: 'SISTEM' });
        hasil.ditutup += 1;
      } catch {
        /* status berubah bersamaan — abaikan */
      }
    }
  }
  return hasil;
}

let pemicuTerpasang = false;
/** Pembayaran tagihan sesi chat lunas (kasir/EDC) → buka chat segera. */
export function pasangPemicuChat() {
  if (pemicuTerpasang) return;
  pemicuTerpasang = true;
  onEvent('pembayaran.dibuat', async ({ tagihanId }) => {
    if (!tagihanId) return;
    const r = await queryOne(
      "SELECT s.id FROM tele_sesi s JOIN tagihan t ON t.kunjungan_id = s.kunjungan_id WHERE t.id = ? AND t.status = 'LUNAS' AND s.jenis = 'CHAT' AND s.status = 'TERJADWAL' LIMIT 1",
      [tagihanId],
    );
    if (r) await bukaJikaSiap(await S.getSesi(r.id), await S.pengaturanTele());
  });
}
