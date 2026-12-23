/**
 * LAYANAN PORTAL PASIEN.
 *
 * ATURAN ISOLASI DATA: setiap query WAJIB difilter `pasien_id` dari sesi portal
 * (req.portal.pasienId) — tidak pernah dari parameter yang dikirim browser —
 * sehingga pasien A tidak bisa melihat data pasien B walau menebak ID.
 */
import crypto from 'node:crypto';
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextNumber } from '../../core/numbering.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { daftar } from '../kunjungan/kunjungan.service.js';
import { STATUS_TIDAK_PRAKTIK, statusTidakPraktik } from '../antrean/antrean.service.js';
import { estimasiAntrean, estimasiResep } from '../antrean/eta.js';

export const BOOKING_HARI_KE_DEPAN = 14;
const NAMA_NAKES = (a) => `TRIM(CONCAT_WS(' ', NULLIF(${a}.gelar_depan,''), CONCAT(${a}.nama, IF(${a}.gelar_belakang IS NULL OR ${a}.gelar_belakang = '', '', CONCAT(', ', ${a}.gelar_belakang)))))`;

const hariIso = (d) => (d.getDay() === 0 ? 7 : d.getDay());
const tglObj = (s) => new Date(`${s}T00:00:00`);

/** Profil singkat pasien (NIK & BPJS disamarkan). */
export async function profil(pasienId) {
  const p = await queryOne(
    `SELECT id, no_rm, nama, jenis_kelamin, tanggal_lahir, no_bpjs, nik, no_hp, email, alergi FROM pasien WHERE id = ? AND deleted_at IS NULL`,
    [pasienId],
  );
  if (!p) throw NotFound('Pasien');
  const notif = await queryOne('SELECT izin_wa, izin_email FROM pasien_notifikasi WHERE pasien_id = ?', [pasienId]);
  const samar = (s, keep = 4) => (s ? `${'•'.repeat(Math.max(0, String(s).length - keep))}${String(s).slice(-keep)}` : null);
  return {
    no_rm: p.no_rm,
    nama: p.nama,
    jenis_kelamin: p.jenis_kelamin,
    tanggal_lahir: p.tanggal_lahir,
    nik: samar(p.nik),
    no_bpjs: samar(p.no_bpjs),
    peserta_jkn: Boolean(p.no_bpjs),
    no_hp: samar(p.no_hp, 3),
    email: p.email ? `${p.email.slice(0, 2)}***@${p.email.split('@')[1] ?? ''}` : null,
    alergi: p.alergi,
    notifikasi: { izin_wa: Boolean(notif?.izin_wa), izin_email: Boolean(notif?.izin_email) },
  };
}

export async function setPreferensi(pasienId, { izin_wa, izin_email }) {
  await query(
    `INSERT INTO pasien_notifikasi (pasien_id, izin_wa, izin_email, updated_by) VALUES (?, ?, ?, NULL)
     ON DUPLICATE KEY UPDATE izin_wa = VALUES(izin_wa), izin_email = VALUES(izin_email), updated_by = NULL`,
    [pasienId, izin_wa ? 1 : 0, izin_email ? 1 : 0],
  );
}

// =============================================================================
// JADWAL & BOOKING (pasien NON-JKN)
// =============================================================================
async function hariLibur(dari, sampai) {
  try {
    const rows = await query("SELECT tanggal FROM sdm_hari_libur WHERE tanggal BETWEEN ? AND ? AND jenis IN ('NASIONAL','CUTI_BERSAMA')", [dari, sampai]);
    return new Set(rows.map((r) => String(r.tanggal).slice(0, 10)));
  } catch {
    return new Set(); // modul SDM tidak terpasang
  }
}

/** Jadwal dokter + sisa kuota non-JKN untuk 14 hari ke depan. */
export async function jadwal({ unit_id } = {}) {
  const today = new Date();
  const dates = [];
  for (let i = 0; i <= BOOKING_HARI_KE_DEPAN; i++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    dates.push(formatDate(d));
  }
  const libur = await hariLibur(dates[0], dates[dates.length - 1]);
  const params = [];
  let unitSql = '';
  if (Number(unit_id) > 0) {
    unitSql = ' AND j.unit_id = ?';
    params.push(Number(unit_id));
  }
  const jadwalRows = await query(
    `SELECT j.id, j.hari, j.jam_mulai, j.jam_selesai, j.kuota, j.kuota_jkn, j.unit_id, u.nama AS unit_nama, j.nakes_id, ${NAMA_NAKES('n')} AS dokter_nama, n.spesialisasi
       FROM jadwal_dokter j JOIN unit u ON u.id = j.unit_id AND u.aktif = 1 AND u.deleted_at IS NULL AND u.jenis = 'POLI'
       JOIN nakes n ON n.id = j.nakes_id AND n.aktif = 1 AND n.deleted_at IS NULL
      WHERE j.aktif = 1${unitSql} ORDER BY u.nama, j.jam_mulai`,
    params,
  );
  const used = await query(
    "SELECT jadwal_id, tanggal, COUNT(*) AS n FROM portal_booking WHERE tanggal BETWEEN ? AND ? AND status IN ('DIPESAN','CHECKIN') GROUP BY jadwal_id, tanggal",
    [dates[0], dates[dates.length - 1]],
  );
  const usedMap = new Map(used.map((u) => [`${u.jadwal_id}:${String(u.tanggal).slice(0, 10)}`, Number(u.n)]));
  // Dokter yang sudah dicatat cuti / tidak praktik / dinas luar (modul visite) tidak ditawarkan pada tanggal tsb.
  const kehadiran = await query("SELECT nakes_id, unit_id, DATE_FORMAT(tanggal, '%Y-%m-%d') AS tanggal, status FROM dokter_kehadiran WHERE tanggal BETWEEN ? AND ?", [dates[0], dates[dates.length - 1]]);
  const dokterLibur = (nakesId, unitId, tgl) => {
    const row = kehadiran.find((k) => k.nakes_id === nakesId && k.tanggal === tgl && Number(k.unit_id) === Number(unitId)) ?? kehadiran.find((k) => k.nakes_id === nakesId && k.tanggal === tgl && Number(k.unit_id) === 0);
    return Boolean(row && STATUS_TIDAK_PRAKTIK.includes(row.status));
  };
  const nowHm = `${String(today.getHours()).padStart(2, '0')}:${String(today.getMinutes()).padStart(2, '0')}`;

  const out = [];
  for (const tgl of dates) {
    if (libur.has(tgl)) continue;
    const h = hariIso(tglObj(tgl));
    for (const j of jadwalRows.filter((x) => x.hari === h)) {
      if (tgl === dates[0] && String(j.jam_selesai).slice(0, 5) <= nowHm) continue; // sudah lewat hari ini
      if (dokterLibur(j.nakes_id, j.unit_id, tgl)) continue;
      const kuota = Math.max(0, j.kuota - j.kuota_jkn);
      const terpakai = usedMap.get(`${j.id}:${tgl}`) ?? 0;
      out.push({
        jadwal_id: j.id, tanggal: tgl, unit_id: j.unit_id, unit_nama: j.unit_nama, dokter_nama: j.dokter_nama, spesialisasi: j.spesialisasi,
        jam_mulai: String(j.jam_mulai).slice(0, 5), jam_selesai: String(j.jam_selesai).slice(0, 5), kuota, sisa: Math.max(0, kuota - terpakai),
      });
    }
  }
  return out;
}

const KODE_HURUF = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tanpa huruf/angka yang mirip (0/O, 1/I)
function kodeBooking(tanggal) {
  const rnd = Array.from(crypto.randomBytes(5), (b) => KODE_HURUF[b % KODE_HURUF.length]).join('');
  return `WB${tanggal.slice(2).replaceAll('-', '')}${rnd}`;
}

/** Penjamin yang boleh dipilih untuk booking online (bukan BPJS). */
export async function penjaminBooking() {
  return query("SELECT id, nama, jenis FROM penjamin WHERE aktif = 1 AND deleted_at IS NULL AND jenis <> 'BPJS' ORDER BY jenis = 'UMUM' DESC, nama");
}

export async function buatBooking(pasienId, { jadwal_id, tanggal, penjamin_id, keluhan }) {
  const today = formatDate();
  const batas = formatDate(new Date(Date.now() + BOOKING_HARI_KE_DEPAN * 86_400_000));
  if (tanggal < today || tanggal > batas) throw BadRequest(`Booking hanya untuk hari ini sampai ${BOOKING_HARI_KE_DEPAN} hari ke depan`);
  if ((await hariLibur(tanggal, tanggal)).has(tanggal)) throw BadRequest('Tanggal tersebut hari libur');

  return transaction(async (conn) => {
    // Kunci baris jadwal → hitung kuota tanpa balapan dengan pemesan lain.
    const j = await queryOne('SELECT * FROM jadwal_dokter WHERE id = ? AND aktif = 1 FOR UPDATE', [jadwal_id], conn);
    if (!j) throw NotFound('Jadwal');
    if (j.hari !== hariIso(tglObj(tanggal))) throw BadRequest('Dokter tidak praktik pada hari tersebut');
    if (tanggal === today) {
      const now = new Date();
      const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      if (String(j.jam_selesai).slice(0, 5) <= hm) throw BadRequest('Jam praktik hari ini sudah selesai');
    }
    const nakes = await queryOne('SELECT id FROM nakes WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [j.nakes_id], conn);
    const unit = await queryOne("SELECT id FROM unit WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND jenis = 'POLI'", [j.unit_id], conn);
    if (!nakes || !unit) throw NotFound('Jadwal');
    if (await statusTidakPraktik(conn, j.nakes_id, j.unit_id, tanggal)) throw Conflict('Dokter tidak praktik pada tanggal tersebut. Silakan pilih jadwal lain.');
    const pj = await queryOne("SELECT id, jenis FROM penjamin WHERE id = ? AND aktif = 1 AND deleted_at IS NULL", [penjamin_id], conn);
    if (!pj) throw BadRequest('Cara bayar tidak valid');
    if (pj.jenis === 'BPJS') throw BadRequest('Pasien JKN/BPJS mendaftar melalui aplikasi Mobile JKN');

    const dobel = await queryOne(
      "SELECT kode_booking FROM portal_booking WHERE pasien_id = ? AND tanggal = ? AND unit_id = ? AND status IN ('DIPESAN','CHECKIN')",
      [pasienId, tanggal, j.unit_id],
      conn,
    );
    if (dobel) throw Conflict(`Anda sudah memiliki booking di poli ini pada tanggal tersebut (${dobel.kode_booking})`);
    const aktif = await queryOne("SELECT COUNT(*) AS n FROM portal_booking WHERE pasien_id = ? AND status = 'DIPESAN' AND tanggal >= CURDATE()", [pasienId], conn);
    if (aktif.n >= 3) throw Conflict('Maksimal 3 booking aktif. Batalkan booking lain terlebih dahulu.');

    const kuota = Math.max(0, j.kuota - j.kuota_jkn);
    const terpakai = await queryOne("SELECT COUNT(*) AS n FROM portal_booking WHERE jadwal_id = ? AND tanggal = ? AND status IN ('DIPESAN','CHECKIN')", [j.id, tanggal], conn);
    if (terpakai.n >= kuota) throw Conflict('Kuota booking online untuk jadwal ini sudah penuh');

    const nomor = await nextNumber(conn, `PORTAL-BOOK-${j.id}-${tanggal.replaceAll('-', '')}`);
    let kode = kodeBooking(tanggal);
    for (let i = 0; i < 3 && (await queryOne('SELECT id FROM portal_booking WHERE kode_booking = ?', [kode], conn)); i++) kode = kodeBooking(tanggal);
    const r = await query(
      'INSERT INTO portal_booking (kode_booking, pasien_id, jadwal_id, unit_id, nakes_id, penjamin_id, tanggal, nomor_urut, keluhan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [kode, pasienId, j.id, j.unit_id, j.nakes_id, pj.id, tanggal, nomor, keluhan ?? null],
      conn,
    );
    return { id: r.insertId, kode_booking: kode, nomor_urut: nomor, tanggal, jam_mulai: String(j.jam_mulai).slice(0, 5) };
  });
}

const SELECT_BOOKING = `
  SELECT b.id, b.kode_booking, b.tanggal, b.nomor_urut, b.status, b.keluhan, b.checkin_at, b.created_at, b.kunjungan_id, b.jenis,
         u.nama AS unit_nama, ${NAMA_NAKES('n')} AS dokter_nama, j.jam_mulai, j.jam_selesai, pj.nama AS penjamin_nama
    FROM portal_booking b JOIN unit u ON u.id = b.unit_id JOIN nakes n ON n.id = b.nakes_id
    JOIN jadwal_dokter j ON j.id = b.jadwal_id JOIN penjamin pj ON pj.id = b.penjamin_id`;

/** Tandai booking lampau yang tidak check-in sebagai TIDAK_DATANG (dijalankan saat dibaca). */
async function tutupBookingLampau() {
  await query("UPDATE portal_booking SET status = 'TIDAK_DATANG' WHERE status = 'DIPESAN' AND tanggal < CURDATE()");
}

export async function bookingSaya(pasienId) {
  await tutupBookingLampau();
  return query(`${SELECT_BOOKING} WHERE b.pasien_id = ? ORDER BY b.tanggal DESC, b.id DESC LIMIT 50`, [pasienId]);
}

export async function batalBooking(pasienId, id) {
  const r = await query("UPDATE portal_booking SET status = 'BATAL' WHERE id = ? AND pasien_id = ? AND status = 'DIPESAN' AND tanggal >= CURDATE()", [id, pasienId]);
  if (!r.affectedRows) throw Conflict('Booking tidak dapat dibatalkan');
}

/**
 * Check-in booking pada hari-H (di anjungan / loket) → kunjungan RJ terbentuk.
 * @param {{ kode_booking:string }} b
 * @param {{ id:number|null }} user  petugas (null bila dari anjungan)
 */
export async function checkin({ kode_booking }, user = { id: null }) {
  const kode = String(kode_booking ?? '').trim().toUpperCase();
  if (!/^WB\d{6}[A-Z0-9]{5}$/.test(kode)) throw NotFound('Kode booking');
  const b = await queryOne('SELECT * FROM portal_booking WHERE kode_booking = ?', [kode]);
  if (!b) throw NotFound('Kode booking');
  if (b.status === 'CHECKIN') throw Conflict('Booking sudah check-in');
  if (b.status !== 'DIPESAN') throw Conflict(`Booking berstatus ${b.status}`);
  // N3-03 (migrasi 741): booking telekonsultasi tidak check-in fisik — kunjungan dibuat saat dokter membuka ruang video.
  if (b.jenis === 'TELEKONSULTASI') throw Conflict('Booking telekonsultasi tidak perlu check-in — sesi dimulai dari ruang video (menu Telekonsultasi di portal)');
  if (String(b.tanggal).slice(0, 10) !== formatDate()) {
    // Pesan dibaca pasien di anjungan → tanggal DD/MM/YYYY, bukan ISO.
    const [y, m, d] = String(b.tanggal).slice(0, 10).split('-');
    throw Conflict(`Check-in hanya pada tanggal kunjungan (${d}/${m}/${y})`);
  }
  // Dokter berhalangan setelah booking dibuat → jangan terbitkan kunjungan otomatis; petugas loket mengalihkan.
  if (await statusTidakPraktik(undefined, b.nakes_id, b.unit_id, formatDate())) {
    throw Conflict('Dokter berhalangan praktik hari ini. Silakan ke loket pendaftaran untuk dialihkan ke dokter lain.');
  }

  // Klaim booking secara atomik → dua anjungan tidak membuat dua kunjungan.
  const claim = await query("UPDATE portal_booking SET status = 'CHECKIN', checkin_at = NOW() WHERE id = ? AND status = 'DIPESAN'", [b.id]);
  if (!claim.affectedRows) throw Conflict('Booking sudah diproses');
  try {
    const k = await daftar(
      { pasien_id: b.pasien_id, jenis: 'RJ', unit_id: b.unit_id, dokter_id: b.nakes_id, penjamin_id: b.penjamin_id, cara_masuk: 'DATANG_SENDIRI', keluhan_utama: b.keluhan ?? null, catatan: `Booking online ${kode}`, abaikan_kuota: true, is_prioritas: false },
      { id: user?.id ?? null },
    );
    await query('UPDATE portal_booking SET kunjungan_id = ? WHERE id = ?', [k.id, b.id]);
    const p = await queryOne('SELECT nama FROM pasien WHERE id = ?', [b.pasien_id]);
    // Respons minimal untuk layar anjungan (tanpa data medis; nama disingkat).
    const inisial = String(p?.nama ?? '').split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 4);
    return { no_registrasi: k.no_registrasi, antrean: k.antrean?.kode ?? null, inisial };
  } catch (err) {
    await query("UPDATE portal_booking SET status = 'DIPESAN', checkin_at = NULL WHERE id = ? AND kunjungan_id IS NULL", [b.id]);
    throw err;
  }
}

/**
 * Status antrean hari ini untuk pasien (poli & farmasi) + perkiraan menit tunggu (N2-24, antrean/eta.js):
 * poli/admisi dari rata-rata layanan aktual per dokter/poli; farmasi dari rata-rata penyiapan resep di depo
 * (racikan / non-racikan) dikurangi waktu yang sudah berjalan.
 */
export async function antreanSaya(pasienId) {
  const rows = await query(
    `SELECT a.id, a.tanggal, a.jenis, a.kode, a.nomor, a.status, a.unit_id, a.nakes_id, a.is_prioritas, u.nama AS unit_nama
       FROM antrean a LEFT JOIN unit u ON u.id = a.unit_id
      WHERE a.tanggal = CURDATE() AND a.pasien_id = ? AND a.status IN ('MENUNGGU','DIPANGGIL','DILAYANI') ORDER BY a.id`,
    [pasienId],
  );
  const out = [];
  for (const a of rows) {
    const dipanggil = await queryOne(
      "SELECT kode FROM antrean WHERE tanggal = CURDATE() AND jenis = ? AND unit_id <=> ? AND status IN ('DIPANGGIL','DILAYANI') ORDER BY dipanggil_at DESC LIMIT 1",
      [a.jenis, a.unit_id],
    );
    let diDepan = 0;
    let estimasi = null;
    let obat = null;
    if (a.jenis === 'FARMASI') {
      // Antrean farmasi: yang ditunggu adalah penyiapan resep, bukan urutan nomor.
      const r = await queryOne(
        "SELECT id, depo_id, racikan, status, waktu_resep FROM resep WHERE antrean_id = ? AND status IN ('DIKIRIM','DITELAAH','DISIAPKAN') ORDER BY id DESC LIMIT 1",
        [a.id],
      );
      if (r) {
        const e = await estimasiResep(r);
        estimasi = e.estimasi_menit;
        obat = { status: r.status === 'DISIAPKAN' ? 'SIAP_DIAMBIL' : 'DISIAPKAN', racikan: Boolean(Number(r.racikan)) };
      }
    } else {
      const e = await estimasiAntrean(a);
      diDepan = e.di_depan;
      estimasi = e.estimasi_menit;
    }
    out.push({ jenis: a.jenis, kode: a.kode, status: a.status, unit_nama: a.unit_nama, di_depan: diDepan, sedang_dipanggil: dipanggil?.kode ?? null, estimasi_menit: estimasi, obat });
  }
  return out;
}

// =============================================================================
// RIWAYAT, HASIL, TAGIHAN, SURAT — semua difilter pasien_id sesi
// =============================================================================
export async function riwayat(pasienId) {
  return query(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.waktu_selesai, u.nama AS unit_nama, ${NAMA_NAKES('n')} AS dokter_nama, pj.nama AS penjamin_nama
       FROM kunjungan k JOIN unit u ON u.id = k.unit_id JOIN penjamin pj ON pj.id = k.penjamin_id LEFT JOIN nakes n ON n.id = k.dokter_id
      WHERE k.pasien_id = ? AND k.status <> 'BATAL' ORDER BY k.waktu_daftar DESC LIMIT 100`,
    [pasienId],
  );
}

/** Hasil penunjang yang SUDAH divalidasi (SELESAI) DAN dirilis petugas ke portal. */
export async function daftarHasil(pasienId) {
  return query(
    `SELECT o.id, o.no_order, o.jenis, o.waktu_order, o.waktu_selesai, u.nama AS unit_nama,
            (SELECT GROUP_CONCAT(l.nama SEPARATOR ', ') FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id WHERE oi.order_id = o.id AND oi.status <> 'BATAL') AS pemeriksaan
       FROM order_penunjang o JOIN kunjungan k ON k.id = o.kunjungan_id JOIN unit u ON u.id = o.unit_tujuan_id
      WHERE k.pasien_id = ? AND o.status = 'SELESAI' AND o.rilis_portal = 1 ORDER BY o.waktu_selesai DESC LIMIT 100`,
    [pasienId],
  );
}

export async function detailHasil(pasienId, orderId) {
  const o = await queryOne(
    `SELECT o.id, o.no_order, o.jenis, o.waktu_order, o.waktu_sampel, o.waktu_selesai, u.nama AS unit_nama, ${NAMA_NAKES('v')} AS validator_nama, ${NAMA_NAKES('d')} AS dokter_pengirim
       FROM order_penunjang o JOIN kunjungan k ON k.id = o.kunjungan_id JOIN unit u ON u.id = o.unit_tujuan_id
       LEFT JOIN nakes v ON v.id = o.validator_id LEFT JOIN nakes d ON d.id = o.dokter_pengirim_id
      WHERE o.id = ? AND k.pasien_id = ? AND o.status = 'SELESAI' AND o.rilis_portal = 1`,
    [orderId, pasienId],
  );
  if (!o) throw NotFound('Hasil'); // sama untuk "tidak ada" & "bukan milik Anda"
  const items = await query(
    `SELECT oi.id, l.nama AS pemeriksaan, oi.hasil_teks, oi.kesan FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
      WHERE oi.order_id = ? AND oi.status <> 'BATAL' ORDER BY oi.id`,
    [o.id],
  );
  const hasil = await query(
    `SELECT h.order_item_id, p.nama AS parameter, h.nilai, h.satuan, h.nilai_rujukan, h.flag
       FROM hasil_lab h JOIN lab_parameter p ON p.id = h.parameter_id JOIN order_penunjang_item oi ON oi.id = h.order_item_id
      WHERE oi.order_id = ? ORDER BY oi.id, p.urutan`,
    [o.id],
  );
  return { ...o, items: items.map((it) => ({ ...it, hasil: hasil.filter((h) => h.order_item_id === it.id) })) };
}

const TAGIHAN_PASIEN = `
  FROM tagihan t LEFT JOIN kunjungan k ON k.id = t.kunjungan_id LEFT JOIN resep r ON r.id = t.resep_id
  WHERE (k.pasien_id = ? OR r.pasien_id = ?) AND t.status IN ('FINAL','LUNAS')`;

export async function daftarTagihan(pasienId) {
  return query(
    `SELECT t.id, t.no_tagihan, t.status, t.total, t.diskon, t.ditanggung, t.dibayar, t.difinalkan_at, k.no_registrasi, k.jenis
       ${TAGIHAN_PASIEN} ORDER BY t.id DESC LIMIT 100`,
    [pasienId, pasienId],
  );
}

export async function detailTagihan(pasienId, id) {
  const t = await queryOne(`SELECT t.*, k.no_registrasi, k.jenis, k.waktu_daftar ${TAGIHAN_PASIEN} AND t.id = ?`, [pasienId, pasienId, id]);
  if (!t) throw NotFound('Tagihan');
  const [items, bayar] = await Promise.all([
    query('SELECT sumber, deskripsi, qty, harga, subtotal FROM tagihan_item WHERE tagihan_id = ? AND deleted_at IS NULL ORDER BY sumber, waktu, id', [id]),
    query('SELECT no_kwitansi, metode, jumlah, waktu FROM pembayaran WHERE tagihan_id = ? AND dibatalkan_at IS NULL ORDER BY waktu', [id]),
  ]);
  const rp = (n) => Math.round(Number(n ?? 0));
  const neto = Math.max(0, rp(t.total) - rp(t.diskon) - rp(t.ditanggung));
  return {
    id: t.id, no_tagihan: t.no_tagihan, status: t.status, no_registrasi: t.no_registrasi, jenis: t.jenis, waktu_daftar: t.waktu_daftar,
    total: rp(t.total), diskon: rp(t.diskon), ditanggung: rp(t.ditanggung), dibayar: rp(t.dibayar), sisa: neto - rp(t.dibayar),
    items, pembayaran: bayar,
  };
}

export async function daftarSurat(pasienId) {
  return query(
    `SELECT s.id, s.no_surat, s.jenis, s.tanggal FROM surat s WHERE s.pasien_id = ? AND s.rilis_portal = 1 AND s.deleted_at IS NULL ORDER BY s.tanggal DESC LIMIT 100`,
    [pasienId],
  );
}

export async function detailSurat(pasienId, id) {
  const s = await queryOne(
    `SELECT s.id, s.no_surat, s.jenis, s.tanggal, s.data, ${NAMA_NAKES('n')} AS dokter_nama, n.no_sip
       FROM surat s JOIN nakes n ON n.id = s.dokter_id WHERE s.id = ? AND s.pasien_id = ? AND s.rilis_portal = 1 AND s.deleted_at IS NULL`,
    [id, pasienId],
  );
  if (!s) throw NotFound('Surat');
  const p = await queryOne('SELECT nama, no_rm, tanggal_lahir, jenis_kelamin FROM pasien WHERE id = ?', [pasienId]);
  return { ...s, pasien: p };
}
