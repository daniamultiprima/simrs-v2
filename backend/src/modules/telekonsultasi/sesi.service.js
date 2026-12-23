/**
 * TELEKONSULTASI PASIEN–RS (N3-03a) — logika sesi.
 *
 * Status: TERJADWAL → (dokter buka ruang; kunjungan RJ terbentuk) DIBUKA → (dokter mulai) BERLANGSUNG →
 *         SELESAI (durasi = selesai − mulai). TERJADWAL/DIBUKA → BATAL (alasan) · TIDAK_HADIR.
 * Syarat buka: persetujuan telemedis pasien sudah tercatat (PP 28/2024; Permenkes 20/2019 — persetujuan
 * pasien atas pelayanan jarak jauh), hari-H dan tidak lebih awal dari `buka_sebelum_menit`.
 * Pasien bergabung hanya bila status DIBUKA/BERLANGSUNG, persetujuan ada, dan (bila diatur) tagihan lunas.
 * Tautan ruang hanya diterbitkan per permintaan berautentikasi (dokter sesi / pasien pemilik) & dicatat.
 * Video: penyedia BAWAAN (WebRTC di dalam SIMRS; bawaan bila integrasi TELEMEDIS_VIDEO nonaktif) → token
 * bergabung namespace /tele + ICE servers; JITSI / URL_TEMPLATE → tautan tab baru (video.js).
 */
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { SETTING_SCHEMAS, SETTING_PERMISSION, getSetting, invalidateSettingsCache } from '../pengaturan/pengaturan.routes.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { daftar } from '../kunjungan/kunjungan.service.js';
import { buatNamaRuang, iceServersUntuk, konfigurasiVideo, tautanPeserta } from './video.js';
import { MASA_TOKEN_DETIK, terbitkanTokenTele } from './sinyal.js';
import { kabarStatusTele, tutupRuangTele } from '../../realtime/tele.js';

// ---- Pengaturan (PUT /pengaturan/telekonsultasi, izin telekonsultasi.kelola) ---------------------
export const TEKS_PERSETUJUAN_BAWAAN =
  'Saya menyetujui pelayanan konsultasi jarak jauh (telekonsultasi) melalui video dan/atau pesan (chat) dengan dokter rumah sakit ini. Saya memahami bahwa: ' +
  '(1) pemeriksaan fisik tidak dapat dilakukan secara langsung sehingga dokter dapat meminta saya datang ke rumah sakit bila diperlukan; ' +
  '(2) dalam keadaan gawat darurat saya harus segera ke IGD terdekat, bukan menunggu telekonsultasi; ' +
  '(3) hasil konsultasi dicatat dalam rekam medis elektronik dan dapat disertai resep elektronik; ' +
  '(4) panggilan video tidak direkam oleh rumah sakit dan saya tidak merekam tanpa izin dokter; isi chat beserta lampirannya disimpan sebagai bagian rekam medis; ' +
  '(5) data saya dilindungi sesuai UU 27/2022 tentang Pelindungan Data Pribadi; ' +
  '(6) biaya mengikuti tarif rumah sakit dan dibayar melalui pembayaran yang tersedia di portal. ' +
  'Dasar: UU 17/2023 & PP 28/2024 (telekesehatan/telemedisin), Permenkes 24/2022 (rekam medis).';

export const SKEMA_PENGATURAN_TELE = z.object({
  aktif: z.boolean().default(false),
  unit_ids: z.array(z.coerce.number().int().positive()).max(100).default([]),
  durasi_menit: z.coerce.number().int().min(5).max(120).default(15),
  buka_sebelum_menit: z.coerce.number().int().min(0).max(240).default(15),
  wajib_lunas_sebelum_gabung: z.boolean().default(false),
  // Bayar di muka: pasien membayar jasa konsultasi (layanan `layanan_tarif`) dari portal SEBELUM dokter membuka
  // ruang — kunjungan & tagihan dibuat saat pasien menekan "Bayar". Dipakai bersama wajib_lunas_sebelum_gabung.
  bayar_di_muka: z.boolean().default(false),
  layanan_tarif: z.string().trim().max(30).default('KONS-SP'),
  // Abaikan tanggal/jam sesi (mis. lingkungan demo / layanan on-demand): ruang boleh dibuka kapan saja.
  abaikan_jadwal: z.boolean().default(false),
  // Kelas Encounter SATUSEHAT untuk kunjungan telekonsultasi. Panduan SATUSEHAT (Resume Medis Rawat Jalan) hanya
  // mendokumentasikan "AMB"; "VR" (virtual, HL7 v3 ActCode) baru dipakai bila SATUSEHAT sudah mengonfirmasi.
  kelas_encounter_satusehat: z.enum(['AMB', 'VR']).default('AMB'),
  teks_persetujuan: z.string().trim().min(50).max(8000).default(TEKS_PERSETUJUAN_BAWAAN),
  versi_persetujuan: z.string().trim().min(1).max(40).default('2026-11-v2'),
  // ---- MODE CHAT (chat.service.js) ----
  chat_aktif: z.boolean().default(false),
  // Kode layanan tarif jasa konsultasi chat (kosong = sama dengan `layanan_tarif` video).
  chat_layanan_tarif: z.string().trim().max(30).default(''),
  // SEJAK_BALASAN: sesi berakhir `chat_durasi_menit` setelah balasan pertama dokter; SAMPAI_DITUTUP: sampai dokter menutup.
  chat_mode_durasi: z.enum(['SEJAK_BALASAN', 'SAMPAI_DITUTUP']).default('SEJAK_BALASAN'),
  chat_durasi_menit: z.coerce.number().int().min(5).max(1440).default(30),
  chat_pengingat_menit: z.coerce.number().int().min(0).max(60).default(5),
  chat_tutup_otomatis: z.boolean().default(true),
  // Dokter belum membalas X menit setelah chat dibuka → notifikasi PENTING ke dokter (0 = nonaktif).
  chat_ingatkan_dokter_menit: z.coerce.number().int().min(0).max(240).default(10),
  chat_lampiran_maks_mb: z.coerce.number().int().min(1).max(20).default(5),
  chat_lampiran_tipe: z.array(z.enum(['image', 'pdf'])).max(2).default(['image', 'pdf']),
  chat_maks_aktif_per_dokter: z.coerce.number().int().min(1).max(100).default(10),
  // Dokter jaga chat (selalu dapat dipilih "dokter jaga" pada poli chat mana pun, di luar jadwal praktik).
  chat_dokter_jaga_ids: z.array(z.coerce.number().int().positive()).max(50).default([]),
});
SETTING_SCHEMAS.telekonsultasi = SKEMA_PENGATURAN_TELE;
SETTING_PERMISSION.telekonsultasi = 'telekonsultasi.kelola';
invalidateSettingsCache();

export async function pengaturanTele() {
  const r = SKEMA_PENGATURAN_TELE.safeParse((await getSetting('telekonsultasi')) ?? {});
  return r.success ? r.data : SKEMA_PENGATURAN_TELE.parse({});
}

// ---- Bantuan -----------------------------------------------------------------------------------
export const STATUS_AKHIR = ['SELESAI', 'BATAL', 'TIDAK_HADIR'];

export const SELECT_SESI = `
  SELECT s.id, s.no_sesi, s.jenis, s.booking_id, s.pasien_id, s.unit_id, s.nakes_id, s.penjamin_id, s.jadwal_mulai, s.jadwal_selesai, s.keluhan,
         s.kunjungan_id, s.status, s.persetujuan_at, s.persetujuan_versi, s.persetujuan_wali, s.dibuka_at, s.mulai_at, s.selesai_at, s.durasi_detik,
         s.catatan, s.alasan_batal, s.dibatalkan_oleh, s.created_at, s.created_by, s.chat_balas_at, s.chat_batas_at, s.ringkasan,
         p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.no_hp, u.nama AS unit_nama, ${NAMA_NAKES_SQL('n')} AS dokter_nama,
         pj.nama AS penjamin_nama, k.no_registrasi, k.status AS kunjungan_status, b.kode_booking
    FROM tele_sesi s JOIN pasien p ON p.id = s.pasien_id JOIN unit u ON u.id = s.unit_id JOIN nakes n ON n.id = s.nakes_id
    JOIN penjamin pj ON pj.id = s.penjamin_id LEFT JOIN kunjungan k ON k.id = s.kunjungan_id LEFT JOIN portal_booking b ON b.id = s.booking_id`;

/**
 * Sinkronkan status sesi dengan booking portal & tanggal (dijalankan saat dibaca; idempoten):
 *  - booking dibatalkan pasien lewat menu Booking → sesi BATAL;
 *  - sesi TERJADWAL yang tanggalnya sudah lewat → TIDAK_HADIR (ruang tidak pernah dibuka).
 */
export async function sinkronStatus() {
  await query(
    `UPDATE tele_sesi s JOIN portal_booking b ON b.id = s.booking_id
        SET s.status = 'BATAL', s.dibatalkan_oleh = 'PASIEN', s.alasan_batal = 'Booking dibatalkan melalui portal'
      WHERE s.status = 'TERJADWAL' AND b.status = 'BATAL'`,
  );
  await query("UPDATE tele_sesi SET status = 'TIDAK_HADIR', ruang = NULL WHERE status = 'TERJADWAL' AND jadwal_mulai < CURDATE()");
}

export async function logSesi(sesiId, peristiwa, { pelaku = 'PETUGAS', penggunaId = null, ip = null, catatan = null } = {}, conn) {
  await query('INSERT INTO tele_sesi_log (sesi_id, peristiwa, pelaku, pengguna_id, ip, catatan) VALUES (?, ?, ?, ?, ?, ?)', [sesiId, peristiwa, pelaku, penggunaId, ip ? String(ip).slice(0, 45) : null, catatan ? String(catatan).slice(0, 500) : null], conn);
}

export async function getSesi(id, conn) {
  const s = await queryOne(`${SELECT_SESI} WHERE s.id = ?`, [id], conn);
  if (!s) throw NotFound('Sesi telekonsultasi');
  return s;
}

/** Dokter sesi (atau superuser) saja yang boleh membuka/memulai/menyelesaikan. */
export function assertDokterSesi(user, s) {
  const superUser = Array.isArray(user?.izin) && user.izin.includes('*');
  if (!superUser && Number(user?.nakesId) !== Number(s.nakes_id)) throw Forbidden('Hanya dokter yang dijadwalkan pada sesi ini yang dapat melakukannya');
}

const tambahMenit = (dt, m) => formatDateTime(new Date(new Date(String(dt).replace(' ', 'T')).getTime() + m * 60_000));

/** Validasi unit/dokter/penjamin untuk sesi baru (dipakai petugas & portal). */
export async function validasiPelayanan(conn, { unit_id: unitId, nakes_id: nakesId, penjamin_id: penjaminId }, cfg) {
  const unit = await queryOne("SELECT id FROM unit WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND jenis = 'POLI'", [unitId], conn);
  if (!unit) throw ValidationError({ unit_id: 'Poliklinik tidak ditemukan / tidak aktif' });
  if (!cfg.unit_ids.includes(Number(unitId))) throw ValidationError({ unit_id: 'Poliklinik ini belum melayani telekonsultasi (Pengaturan Telekonsultasi)' });
  const dokter = await queryOne("SELECT id FROM nakes WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI')", [nakesId], conn);
  if (!dokter) throw ValidationError({ nakes_id: 'Dokter tidak ditemukan / tidak aktif' });
  const pj = await queryOne('SELECT id, jenis FROM penjamin WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [penjaminId], conn);
  if (!pj) throw ValidationError({ penjamin_id: 'Cara bayar tidak valid' });
  if (pj.jenis === 'BPJS') throw ValidationError({ penjamin_id: 'Telekonsultasi rawat jalan RS tidak dijamin JKN — pilih cara bayar lain' });
}

/** Sesi dijadwalkan petugas (mis. kontrol jarak jauh yang disepakati saat kunjungan). */
export async function jadwalkanPetugas(b, userId) {
  const cfg = await pengaturanTele();
  if (!cfg.aktif) throw new AppError(409, 'TELE_NONAKTIF', 'Layanan telekonsultasi belum diaktifkan (Pengaturan Telekonsultasi)');
  if (b.jadwal_mulai.slice(0, 10) < formatDate()) throw ValidationError({ jadwal_mulai: 'Jadwal tidak boleh di masa lalu' });
  return transaction(async (conn) => {
    await validasiPelayanan(conn, b, cfg);
    const p = await queryOne('SELECT id, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id], conn);
    if (!p) throw ValidationError({ pasien_id: 'Pasien tidak ditemukan' });
    if (p.is_meninggal) throw Conflict('Pasien tercatat sudah meninggal dunia');
    const no = await nextDailyNo(conn, 'TK');
    const r = await query(
      `INSERT INTO tele_sesi (no_sesi, pasien_id, unit_id, nakes_id, penjamin_id, jadwal_mulai, jadwal_selesai, keluhan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.pasien_id, b.unit_id, b.nakes_id, b.penjamin_id, b.jadwal_mulai, tambahMenit(b.jadwal_mulai, cfg.durasi_menit), b.keluhan ?? null, userId],
      conn,
    );
    await logSesi(r.insertId, 'DIBUAT', { penggunaId: userId, catatan: 'Dijadwalkan petugas' }, conn);
    return r.insertId;
  });
}

/**
 * Sesi dari booking portal yang sudah dibuat (portal.service.buatBooking) — dipanggil di modul portal-tele.
 * @param {{ bookingId:number, pasienId:number, jadwal:object, tanggal:string, nomorUrut:number, keluhan?:string|null }} p
 */
export async function sesiDariBooking({ bookingId, pasienId, jadwal, tanggal, nomorUrut, keluhan }, cfg) {
  return transaction(async (conn) => {
    await query("UPDATE portal_booking SET jenis = 'TELEKONSULTASI' WHERE id = ? AND pasien_id = ?", [bookingId, pasienId], conn);
    const b = await queryOne('SELECT * FROM portal_booking WHERE id = ?', [bookingId], conn);
    // Perkiraan jam = jam mulai praktik + (nomor urut − 1) × durasi sesi.
    const mulai = tambahMenit(`${tanggal} ${String(jadwal.jam_mulai).slice(0, 8)}`, (Number(nomorUrut) - 1) * cfg.durasi_menit);
    const no = await nextDailyNo(conn, 'TK');
    const r = await query(
      `INSERT INTO tele_sesi (no_sesi, booking_id, pasien_id, unit_id, nakes_id, penjamin_id, jadwal_mulai, jadwal_selesai, keluhan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, bookingId, pasienId, b.unit_id, b.nakes_id, b.penjamin_id, mulai, tambahMenit(mulai, cfg.durasi_menit), keluhan ?? null],
      conn,
    );
    await logSesi(r.insertId, 'DIBUAT', { pelaku: 'PASIEN', catatan: `Booking portal ${b.kode_booking}` }, conn);
    return r.insertId;
  });
}

/** Persetujuan telemedis dari portal. */
export async function catatPersetujuan(s, { versi, ip, wali }, cfg) {
  if (STATUS_AKHIR.includes(s.status)) throw Conflict(`Sesi sudah ${s.status.toLowerCase().replace('_', ' ')}`);
  if (versi !== cfg.versi_persetujuan) throw new AppError(409, 'VERSI_PERSETUJUAN', 'Teks persetujuan sudah diperbarui — muat ulang halaman lalu baca kembali');
  if (s.persetujuan_at) return s;
  await query('UPDATE tele_sesi SET persetujuan_at = NOW(), persetujuan_versi = ?, persetujuan_ip = ?, persetujuan_wali = ? WHERE id = ? AND persetujuan_at IS NULL', [versi, ip ? String(ip).slice(0, 45) : null, wali ? 1 : 0, s.id]);
  await logSesi(s.id, 'PERSETUJUAN', { pelaku: wali ? 'WALI' : 'PASIEN', ip, catatan: `Versi ${versi}` });
  return getSesi(s.id);
}

/**
 * Dokter membuka ruang: klaim status secara atomik → daftarkan kunjungan RJ → nama ruang acak.
 * @returns {Promise<object>} sesi terbaru
 */
export async function bukaRuang(s, user, cfg) {
  if (s.jenis === 'CHAT') throw Conflict('Sesi chat dibuka otomatis setelah pasien siap — buka dari Kotak Chat');
  if (s.status === 'DIBUKA' || s.status === 'BERLANGSUNG') return s;
  if (s.status !== 'TERJADWAL') throw Conflict(`Sesi berstatus ${s.status} tidak dapat dibuka`);
  if (s.booking_id) {
    const b = await queryOne('SELECT status FROM portal_booking WHERE id = ?', [s.booking_id]);
    if (b?.status === 'BATAL') throw Conflict('Booking telah dibatalkan pasien');
  }
  if (!s.persetujuan_at) throw new AppError(409, 'BELUM_PERSETUJUAN', 'Pasien belum memberikan persetujuan telemedis di portal');
  if (!cfg.abaikan_jadwal) {
    const tgl = String(s.jadwal_mulai).slice(0, 10);
    if (tgl !== formatDate()) throw Conflict(`Ruang hanya dapat dibuka pada tanggal sesi (${tgl})`);
    const bolehSejak = new Date(new Date(String(s.jadwal_mulai).replace(' ', 'T')).getTime() - cfg.buka_sebelum_menit * 60_000);
    if (Date.now() < bolehSejak.getTime()) throw Conflict(`Ruang dapat dibuka mulai ${formatDateTime(bolehSejak).slice(11, 16)}`);
  }
  // Integrasi video nonaktif → panggilan BAWAAN (WebRTC). Penyedia tak dikenal → 503 sebelum kunjungan dibuat.
  const video = await konfigurasiVideo();
  const ruang = buatNamaRuang(video.aktif ? video.konfigurasi?.awalan_ruang : null);

  const klaim = await query("UPDATE tele_sesi SET status = 'DIBUKA', ruang = ?, dibuka_at = NOW(), dibuka_by = ? WHERE id = ? AND status = 'TERJADWAL'", [ruang, user.id, s.id]);
  if (!klaim.affectedRows) throw Conflict('Sesi sedang diproses pengguna lain');
  try {
    const kunjunganId = await pastikanKunjungan(s, user.id);
    await query('UPDATE tele_sesi SET kunjungan_id = ? WHERE id = ?', [kunjunganId, s.id]);
    if (s.booking_id) await query("UPDATE portal_booking SET status = 'CHECKIN', checkin_at = COALESCE(checkin_at, NOW()), kunjungan_id = ? WHERE id = ?", [kunjunganId, s.booking_id]);
  } catch (err) {
    await query("UPDATE tele_sesi SET status = 'TERJADWAL', ruang = NULL, dibuka_at = NULL, dibuka_by = NULL WHERE id = ? AND kunjungan_id IS NULL", [s.id]);
    throw err;
  }
  await logSesi(s.id, 'DIBUKA', { penggunaId: user.id });
  return getSesi(s.id);
}

/** Buat kunjungan RJ telekonsultasi (dipakai saat ruang dibuka atau saat pasien bayar di muka). */
export async function pastikanKunjungan(s, userId) {
  if (s.kunjungan_id) return s.kunjungan_id;
  const k = await daftar(
    { pasien_id: s.pasien_id, jenis: 'RJ', unit_id: s.unit_id, dokter_id: s.nakes_id, penjamin_id: s.penjamin_id, cara_masuk: 'TELEKONSULTASI', keluhan_utama: s.keluhan ?? null, catatan: `Telekonsultasi ${s.no_sesi}`, abaikan_kuota: true, is_prioritas: false },
    { id: userId },
  );
  const r = await query('UPDATE tele_sesi SET kunjungan_id = ? WHERE id = ? AND kunjungan_id IS NULL', [k.id, s.id]);
  if (!r.affectedRows) return (await queryOne('SELECT kunjungan_id FROM tele_sesi WHERE id = ?', [s.id])).kunjungan_id;
  return k.id;
}

/**
 * BAYAR DI MUKA (portal): pastikan kunjungan + tagihan jasa konsultasi telemedisin, lalu FINAL agar bisa dibayar
 * online (Midtrans/Xendit). Idempoten — panggilan ulang mengembalikan tagihan yang sama.
 * Catatan: obat dari e-resep sesi ini ditagih terpisah saat diserahkan farmasi (tagihan konsultasi sudah lunas).
 */
/** Kode layanan tarif per jenis sesi (CHAT memakai `chat_layanan_tarif` bila diisi). */
export const kodeTarifSesi = (s, cfg) => (s.jenis === 'CHAT' && cfg.chat_layanan_tarif ? cfg.chat_layanan_tarif : cfg.layanan_tarif);
/** Sesi chat dibuka setelah lunas bila RS mengatur bayar di muka ATAU wajib lunas. */
export const chatWajibBayar = (cfg) => Boolean(cfg.bayar_di_muka || cfg.wajib_lunas_sebelum_gabung);

export async function siapkanBayarDiMuka(s, cfg) {
  if (!(cfg.bayar_di_muka || (s.jenis === 'CHAT' && chatWajibBayar(cfg)))) throw Conflict('Pembayaran di muka tidak diaktifkan untuk telekonsultasi');
  if (!['TERJADWAL', 'DIBUKA'].includes(s.status)) throw Conflict(`Sesi berstatus ${s.status}`);
  if (!s.persetujuan_at) throw new AppError(409, 'BELUM_PERSETUJUAN', 'Berikan persetujuan telemedis terlebih dahulu');
  const { addItem } = await import('../billing/billing.core.js');
  const { finalkan } = await import('../billing/billing.service.js');
  const { getTarif } = await import('../master/tarif.service.js');
  const kunjunganId = await pastikanKunjungan(s, s.created_by ?? null);
  let t = await queryOne('SELECT id, status FROM tagihan WHERE kunjungan_id = ?', [kunjunganId]);
  if (!t || t.status === 'TERBUKA') {
    await transaction(async (conn) => {
      const ada = await queryOne("SELECT ti.id FROM tagihan_item ti JOIN tagihan tg ON tg.id = ti.tagihan_id WHERE tg.kunjungan_id = ? AND ti.ref_tipe = 'tele_sesi' AND ti.ref_id = ?", [kunjunganId, s.id], conn);
      if (ada) return;
      const kode = kodeTarifSesi(s, cfg);
      const lay = await queryOne('SELECT id FROM layanan WHERE kode = ? AND aktif = 1 AND deleted_at IS NULL', [kode], conn);
      if (!lay) throw Conflict(`Layanan tarif telemedisin "${kode}" tidak ditemukan (Pengaturan Telekonsultasi)`);
      const tarif = await getTarif(lay.id, null, null, conn);
      if (!(tarif.tarif > 0)) throw Conflict(`Tarif layanan "${kode}" belum diisi`);
      await addItem(conn, { kunjunganId, sumber: 'TINDAKAN', refTipe: 'tele_sesi', refId: s.id, deskripsi: `${tarif.nama} (telemedisin ${s.jenis === 'CHAT' ? 'chat ' : ''}${s.no_sesi})`, unitId: s.unit_id, qty: 1, harga: tarif.tarif });
    });
    t = await queryOne('SELECT id, status FROM tagihan WHERE kunjungan_id = ?', [kunjunganId]);
    if (t.status === 'TERBUKA') await finalkan(t.id, s.created_by ?? null);
  }
  await logSesi(s.id, 'TAGIHAN_DI_MUKA', { pelaku: 'PASIEN' });
  return tagihanSesi(kunjunganId);
}

/**
 * Akses ruang untuk peserta sah (dicatat).
 *  - BAWAAN: { penyedia:'BAWAAN', url:null, token (namespace /tele, ±2 jam), ice_servers, turn, peran, status }
 *  - JITSI / URL_TEMPLATE: { penyedia, url, berToken, kedaluwarsa_menit } (dibuka di tab baru)
 */
export async function tautanGabung(s, { peran, nama, penggunaId = null, ip = null, pelaku = 'PETUGAS' }) {
  if (!['DIBUKA', 'BERLANGSUNG'].includes(s.status)) throw Conflict(s.status === 'TERJADWAL' ? 'Ruang belum dibuka dokter' : `Sesi sudah ${s.status.toLowerCase().replace('_', ' ')}`);
  const row = await queryOne('SELECT ruang FROM tele_sesi WHERE id = ?', [s.id]);
  if (!row?.ruang) throw Conflict('Ruang video tidak tersedia');
  const video = await konfigurasiVideo();
  let t;
  if (video.penyedia === 'BAWAAN') {
    const token = terbitkanTokenTele({ sesiId: s.id, peran, nama, ruang: row.ruang, pelaku, penggunaId });
    const ice = await iceServersUntuk(video, { label: s.no_sesi, ttlDetik: MASA_TOKEN_DETIK });
    t = { penyedia: 'BAWAAN', url: null, berToken: true, kedaluwarsa_menit: MASA_TOKEN_DETIK / 60, token, ice_servers: ice.iceServers, turn: ice.turn, peran, status: s.status };
  } else {
    t = { penyedia: video.penyedia, ...tautanPeserta({ ...video, konfigurasi: { ...video.konfigurasi, penyedia: video.penyedia } }, { ruang: row.ruang, nama, moderator: peran === 'DOKTER' }) };
  }
  await logSesi(s.id, peran === 'DOKTER' ? 'GABUNG_DOKTER' : 'GABUNG_PASIEN', { pelaku, penggunaId, ip, catatan: video.penyedia === 'BAWAAN' ? 'Video bawaan (WebRTC)' : video.penyedia });
  return t;
}

export async function mulai(s, user) {
  if (s.jenis === 'CHAT') throw Conflict('Sesi chat dimulai otomatis saat dokter mengirim balasan pertama');
  if (s.status !== 'DIBUKA') throw Conflict(s.status === 'BERLANGSUNG' ? 'Sesi sudah berlangsung' : `Sesi berstatus ${s.status} tidak dapat dimulai`);
  const r = await query("UPDATE tele_sesi SET status = 'BERLANGSUNG', mulai_at = NOW() WHERE id = ? AND status = 'DIBUKA'", [s.id]);
  if (!r.affectedRows) throw Conflict('Status sesi berubah, muat ulang');
  await logSesi(s.id, 'MULAI', { penggunaId: user.id });
  kabarStatusTele(s.id, 'BERLANGSUNG');
  return getSesi(s.id);
}

export async function selesai(s, user, catatan) {
  if (s.status !== 'BERLANGSUNG') throw Conflict(s.status === 'DIBUKA' ? 'Mulai sesi terlebih dahulu (durasi dihitung sejak mulai)' : `Sesi berstatus ${s.status} tidak dapat diselesaikan`);
  const r = await query(
    "UPDATE tele_sesi SET status = 'SELESAI', selesai_at = NOW(), durasi_detik = TIMESTAMPDIFF(SECOND, mulai_at, NOW()), ruang = NULL, catatan = COALESCE(?, catatan) WHERE id = ? AND status = 'BERLANGSUNG'",
    [catatan ?? null, s.id],
  );
  if (!r.affectedRows) throw Conflict('Status sesi berubah, muat ulang');
  await logSesi(s.id, 'SELESAI', { penggunaId: user.id, catatan });
  tutupRuangTele(s.id, 'SELESAI'); // panggilan video bawaan diakhiri untuk kedua peserta
  return getSesi(s.id);
}

/** Batal oleh petugas / pasien. Kunjungan yang sudah terbentuk TIDAK dibatalkan otomatis (dilakukan di pendaftaran). */
export async function batal(s, { alasan, oleh, penggunaId = null, ip = null }) {
  if (!['TERJADWAL', 'DIBUKA'].includes(s.status)) throw Conflict(`Sesi berstatus ${s.status} tidak dapat dibatalkan`);
  if (oleh === 'PASIEN' && s.status !== 'TERJADWAL') throw Conflict('Ruang sudah dibuka dokter — hubungi rumah sakit untuk membatalkan');
  const r = await query("UPDATE tele_sesi SET status = 'BATAL', ruang = NULL, alasan_batal = ?, dibatalkan_oleh = ? WHERE id = ? AND status IN ('TERJADWAL','DIBUKA')", [alasan, oleh, s.id]);
  if (!r.affectedRows) throw Conflict('Status sesi berubah, muat ulang');
  if (s.booking_id) await query("UPDATE portal_booking SET status = 'BATAL' WHERE id = ? AND status = 'DIPESAN'", [s.booking_id]);
  await logSesi(s.id, 'BATAL', { pelaku: oleh === 'PASIEN' ? 'PASIEN' : 'PETUGAS', penggunaId, ip, catatan: alasan });
  tutupRuangTele(s.id, 'BATAL');
  return getSesi(s.id);
}

export async function tidakHadir(s, user) {
  if (!['TERJADWAL', 'DIBUKA'].includes(s.status)) throw Conflict(`Sesi berstatus ${s.status} tidak dapat ditandai tidak hadir`);
  if (new Date(String(s.jadwal_mulai).replace(' ', 'T')).getTime() > Date.now()) throw Conflict('Jadwal sesi belum tiba');
  const r = await query("UPDATE tele_sesi SET status = 'TIDAK_HADIR', ruang = NULL WHERE id = ? AND status IN ('TERJADWAL','DIBUKA')", [s.id]);
  if (!r.affectedRows) throw Conflict('Status sesi berubah, muat ulang');
  await logSesi(s.id, 'TIDAK_HADIR', { penggunaId: user.id });
  tutupRuangTele(s.id, 'TIDAK_HADIR');
  return getSesi(s.id);
}

/** Tagihan kunjungan sesi (untuk pasien: status bayar; tanpa rincian internal). */
export async function tagihanSesi(kunjunganId) {
  if (!kunjunganId) return null;
  const t = await queryOne('SELECT id, no_tagihan, status, total, diskon, ditanggung, dibayar FROM tagihan WHERE kunjungan_id = ?', [kunjunganId]);
  if (!t) return null;
  const sisa = Math.max(0, Number(t.total) - Number(t.diskon) - Number(t.ditanggung) - Number(t.dibayar));
  return { id: t.id, no_tagihan: t.no_tagihan, status: t.status, sisa, dapat_dibayar_online: t.status === 'FINAL' && sisa > 0 };
}


