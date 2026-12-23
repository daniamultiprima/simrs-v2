/**
 * RUJUKAN INTERNAL GRUP RS (N3-04) — memakai data rujukan yang sudah ada (modules/rujukan).
 *
 * Alur (anggota A → anggota B, lewat hub; hub juga bisa menjadi simpul bila "ikut layanan"):
 *   A: rujukan KELUAR (status DIKIRIM) dipilih → RINGKASAN rujukan disusun → outbox grup_rujukan
 *      → POST hub /m2m/hub/rujukan (tanda tangan kunci A)
 *   HUB: verifikasi A, tujuan ≠ A & AKTIF → teruskan ke B (tanda tangan kunci hub milik B), catat RUTE
 *        (uid, asal, tujuan, status) — HUB TIDAK MENYIMPAN ISI/IDENTITAS PASIEN
 *   B: simpan rujukan MASUK (MENUNGGU) → petugas TERIMA (pilih pasien lokal → rujukan MASUK lokal
 *      berstatus DITERIMA dibuat) / TOLAK (alasan) → status dikirim balik lewat hub → A memperbarui
 *      rujukan lokalnya (DIKIRIM → DITERIMA/DITOLAK). A boleh MEMBATALKAN selama B belum memutuskan.
 *
 * Minimisasi (UU 27/2022 Ps. 16; Permenkes 24/2022): ringkasan berisi identitas minimum untuk
 * pendaftaran/SEP di RS tujuan (nama, JK, tanggal lahir, NIK, No. BPJS) + isi klinis rujukan.
 * TIDAK dikirim: alamat, telepon, No. RM asal, RME lain. Dasar layanan = rujukan KELUAR yang sah.
 * Pengiriman andal: outbox + pekerja (coba ulang 1→60 menit, maks 10×) + kirim ulang manual.
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDateTime } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { bacaKonfigurasi, kodeSimpul } from './konfigurasi.js';
import { panggilAnggota } from './hub.service.js';
import { panggilHub } from './anggota.service.js';

const MAKS_PERCOBAAN = 10;
const tunda = (n) => Math.min(60, 2 ** Math.max(0, n - 1));
const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

const t = (max) => z.string().max(max).nullable();
export const payloadSchema = z
  .object({
    versi: z.literal(1),
    pasien: z
      .object({
        nama: z.string().trim().min(1).max(150),
        jenis_kelamin: z.enum(['L', 'P']),
        tanggal_lahir: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        nik: z.string().regex(/^\d{16}$/).nullable(),
        no_bpjs: z.string().regex(/^\d{13}$/).nullable(),
      })
      .strict(),
    rujukan: z
      .object({
        no_rujukan_asal: z.string().max(30),
        jenis: z.enum(['RUJUKAN', 'RUJUK_BALIK']),
        alasan: z.enum(['KOMPETENSI', 'SARANA', 'TENAGA', 'TEMPAT_TIDUR', 'PERMINTAAN_PASIEN', 'LAINNYA']),
        kompetensi_kelompok: t(120),
        poli_tujuan: t(100),
        diagnosa_kode: t(10),
        diagnosa_teks: t(255),
        ringkasan_klinis: t(5000),
        pemeriksaan_penunjang: t(5000),
        terapi: t(5000),
        kondisi_saat_dirujuk: t(2000),
        transportasi: t(60),
        pendamping: t(120),
        tanggal_rujukan: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
        dokter_perujuk: t(200),
        no_rujukan_bpjs: t(40),
      })
      .strict(),
  })
  .strict();

const KODE = z.string().regex(/^[A-Z0-9][A-Z0-9_-]{1,19}$/);
export const relaiRujukanSchema = z.object({ uid: z.uuid(), tujuan_kode: KODE, payload: payloadSchema }).strict();
export const rujukanMasukSchema = z.object({ uid: z.uuid(), asal_kode: KODE, asal_nama: z.string().min(1).max(150), payload: payloadSchema }).strict();
export const statusSchema = z
  .object({ uid: z.uuid(), status: z.enum(['DITERIMA', 'DITOLAK', 'BATAL']), alasan: z.string().trim().max(255).nullable() })
  .strict();

/** Ringkasan rujukan dari rujukan KELUAR lokal. */
async function susunPayload(r) {
  const nik = /^\d{16}$/.test(String(r.nik ?? '')) ? r.nik : null;
  const bpjs = /^\d{13}$/.test(String(r.no_bpjs ?? '')) ? r.no_bpjs : null;
  return {
    versi: 1,
    pasien: { nama: r.pasien_nama, jenis_kelamin: r.jenis_kelamin === 'P' ? 'P' : 'L', tanggal_lahir: String(r.tanggal_lahir).slice(0, 10), nik, no_bpjs: bpjs },
    rujukan: {
      no_rujukan_asal: r.no_rujukan,
      jenis: r.jenis,
      alasan: r.alasan,
      kompetensi_kelompok: r.kompetensi_kelompok ?? null,
      poli_tujuan: r.poli_tujuan ?? null,
      diagnosa_kode: r.diagnosa_kode ?? null,
      diagnosa_teks: r.diagnosa_teks ?? null,
      ringkasan_klinis: r.ringkasan_klinis ?? null,
      pemeriksaan_penunjang: r.pemeriksaan_penunjang ?? null,
      terapi: r.terapi ?? null,
      kondisi_saat_dirujuk: r.kondisi_saat_dirujuk ?? null,
      transportasi: r.transportasi ?? null,
      pendamping: r.pendamping ?? null,
      tanggal_rujukan: String(r.tanggal_rujukan).slice(0, 19),
      dokter_perujuk: r.dokter_nama ?? null,
      no_rujukan_bpjs: r.no_rujukan_bpjs ?? null,
    },
  };
}

/** Daftar RS tujuan rujukan grup (tanpa RS ini sendiri). */
export async function direktori({ requestId } = {}) {
  const konf = await bacaKonfigurasi();
  const sendiri = kodeSimpul(konf);
  if (!sendiri) throw new AppError(409, 'GRUP_BUKAN_SIMPUL', 'Instalasi ini belum menjadi simpul layanan grup (anggota aktif, atau hub yang ikut layanan)');
  if (konf.peran === 'HUB') {
    return query("SELECT kode, nama FROM grup_anggota WHERE status = 'AKTIF' ORDER BY nama");
  }
  const rows = await panggilHub({ path: '/hub/direktori', requestId });
  return (Array.isArray(rows) ? rows : []).filter((r) => r && r.kode !== sendiri).map((r) => ({ kode: String(r.kode).slice(0, 20), nama: String(r.nama ?? '').slice(0, 150) }));
}

/** Direktori untuk anggota (M2M di hub): anggota AKTIF lain + hub bila ikut layanan. */
export async function direktoriHub(pemintaKode) {
  const konf = await bacaKonfigurasi();
  const rows = await query("SELECT kode, nama FROM grup_anggota WHERE status = 'AKTIF' AND kode <> ? ORDER BY nama", [pemintaKode]);
  if (konf.ikut_layanan && konf.kode_rs) rows.unshift({ kode: konf.kode_rs, nama: konf.nama_rs });
  return rows;
}

// ---- Daftar & detail -------------------------------------------------------------------------
export async function daftar({ arah, status, limit, offset }) {
  const where = ['1=1'];
  const params = [];
  if (arah) {
    where.push('g.arah = ?');
    params.push(arah);
  }
  if (status) {
    where.push('g.status = ?');
    params.push(status);
  }
  const w = where.join(' AND ');
  const [rows, total] = await Promise.all([
    query(
      `SELECT g.id, g.uid, g.arah, g.rujukan_id, g.mitra_kode, g.mitra_nama, g.status, g.alasan, g.kirim_jenis, g.kirim_status, g.kirim_percobaan,
              g.kirim_galat, g.terkirim_at, g.diputuskan_at, g.created_at,
              JSON_UNQUOTE(JSON_EXTRACT(g.payload, '$.pasien.nama')) AS pasien_nama,
              JSON_UNQUOTE(JSON_EXTRACT(g.payload, '$.rujukan.diagnosa_teks')) AS diagnosa_teks,
              JSON_UNQUOTE(JSON_EXTRACT(g.payload, '$.rujukan.diagnosa_kode')) AS diagnosa_kode,
              JSON_UNQUOTE(JSON_EXTRACT(g.payload, '$.rujukan.poli_tujuan')) AS poli_tujuan,
              r.no_rujukan
         FROM grup_rujukan g LEFT JOIN rujukan r ON r.id = g.rujukan_id
        WHERE ${w} ORDER BY g.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM grup_rujukan g WHERE ${w}`, params),
  ]);
  return { rows, total: Number(total.n) };
}

export async function detail(id, user, req) {
  const g = await queryOne(
    `SELECT g.*, r.no_rujukan, r.pasien_id, d.nama AS dikirim_oleh_nama, p.nama AS diputuskan_oleh_nama
       FROM grup_rujukan g LEFT JOIN rujukan r ON r.id = g.rujukan_id
       LEFT JOIN pengguna d ON d.id = g.dikirim_oleh LEFT JOIN pengguna p ON p.id = g.diputuskan_oleh WHERE g.id = ?`,
    [id],
  );
  if (!g) throw NotFound('Rujukan grup');
  // KEAMANAN: bila sudah tertaut pasien lokal → aturan pasien rahasia + log akses RM.
  if (g.pasien_id) await assertAksesPasien(user, g.pasien_id, { req, sumber: 'Rujukan grup' });
  return { ...g, payload: parse(g.payload) };
}

/** Kandidat pasien lokal untuk rujukan MASUK (NIK / No. BPJS / nama + tanggal lahir). */
export async function kandidatPasien(id, user) {
  const g = await queryOne("SELECT payload FROM grup_rujukan WHERE id = ? AND arah = 'MASUK'", [id]);
  if (!g) throw NotFound('Rujukan grup masuk');
  const p = parse(g.payload).pasien;
  return query(
    `SELECT id, no_rm, nama, jenis_kelamin, tanggal_lahir,
            (nik IS NOT NULL AND nik = ?) AS cocok_nik, (no_bpjs IS NOT NULL AND no_bpjs = ?) AS cocok_bpjs
       FROM pasien
      WHERE deleted_at IS NULL${hasPermission(user.izin, 'akses.rahasia') ? '' : ' AND is_rahasia = 0'} AND ((? IS NOT NULL AND nik = ?) OR (? IS NOT NULL AND no_bpjs = ?) OR (tanggal_lahir = ? AND nama LIKE ?))
      ORDER BY cocok_nik DESC, cocok_bpjs DESC, nama LIMIT 10`,
    [p.nik, p.no_bpjs, p.nik, p.nik, p.no_bpjs, p.no_bpjs, p.tanggal_lahir, `%${String(p.nama).replace(/[\\%_]/g, (c) => `\\${c}`).split(/\s+/)[0]}%`],
  );
}

// ---- Aksi simpul ------------------------------------------------------------------------------
export async function kirim({ rujukan_id, tujuan_kode }, user, req) {
  const konf = await bacaKonfigurasi();
  const sendiri = kodeSimpul(konf);
  if (!sendiri) throw new AppError(409, 'GRUP_BUKAN_SIMPUL', 'Instalasi ini belum menjadi simpul layanan grup');
  if (tujuan_kode === sendiri) throw BadRequest('Tujuan tidak boleh RS ini sendiri');
  const tujuan = (await direktori({ requestId: req.id })).find((d) => d.kode === tujuan_kode);
  if (!tujuan) throw new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { tujuan_kode: 'RS tujuan bukan anggota aktif grup' });
  const r0 = await queryOne('SELECT pasien_id FROM rujukan WHERE id = ? AND deleted_at IS NULL', [rujukan_id]);
  if (!r0) throw NotFound('Rujukan');
  await assertAksesPasien(user, r0.pasien_id, { req, sumber: 'Rujukan grup (kirim)' }); // KEAMANAN: pasien rahasia + log akses RM
  const id = await transaction(async (conn) => {
    const r = await queryOne(
      `SELECT r.*, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.nik, p.no_bpjs, ${NAMA_NAKES_SQL('n')} AS dokter_nama
         FROM rujukan r JOIN pasien p ON p.id = r.pasien_id LEFT JOIN nakes n ON n.id = r.dokter_id
        WHERE r.id = ? AND r.deleted_at IS NULL FOR UPDATE`,
      [rujukan_id],
      conn,
    );
    if (r.arah !== 'KELUAR') throw Conflict('Hanya rujukan KELUAR yang dapat dikirim ke RS grup');
    if (r.status !== 'DIKIRIM') throw Conflict(`Rujukan berstatus ${r.status} — hanya rujukan DIKIRIM (belum dijawab) yang dapat dikirim`);
    const aktif = await queryOne("SELECT mitra_kode FROM grup_rujukan WHERE rujukan_id = ? AND arah = 'KELUAR' AND status IN ('MENUNGGU','DITERIMA')", [rujukan_id], conn);
    if (aktif) throw Conflict(`Rujukan ini sudah dikirim ke ${aktif.mitra_kode}`);
    const payload = await susunPayload(r);
    const v = payloadSchema.safeParse(payload);
    if (!v.success) throw BadRequest(`Data rujukan belum lengkap untuk dikirim: ${v.error.issues[0]?.path.join('.')} ${v.error.issues[0]?.message}`);
    const ins = await query(
      `INSERT INTO grup_rujukan (uid, arah, rujukan_id, mitra_kode, mitra_nama, payload, status, dikirim_oleh, kirim_jenis, kirim_status, kirim_berikut_at)
       VALUES (?, 'KELUAR', ?, ?, ?, ?, 'MENUNGGU', ?, 'RUJUKAN', 'MENUNGGU', NOW())`,
      [crypto.randomUUID(), rujukan_id, tujuan.kode, tujuan.nama, JSON.stringify(v.data), user.id],
      conn,
    );
    // Faskes tujuan rujukan lokal mengikuti RS grup (bila belum diisi sama).
    await query('UPDATE rujukan SET faskes_kode = ?, faskes_nama = ? WHERE id = ?', [tujuan.kode, tujuan.nama, rujukan_id], conn);
    return ins.insertId;
  });
  const hasil = await kirimPesan(id, { requestId: req.id });
  return { id, terkirim: hasil.ok, galat: hasil.ok ? null : hasil.galat };
}

export async function terima(id, { pasien_id }, user, req) {
  await assertAksesPasien(user, pasien_id, { req, aksi: 'TULIS', sumber: 'Rujukan grup (terima)' });
  const out = await transaction(async (conn) => {
    const g = await queryOne("SELECT * FROM grup_rujukan WHERE id = ? AND arah = 'MASUK' FOR UPDATE", [id], conn);
    if (!g) throw NotFound('Rujukan grup masuk');
    if (g.status !== 'MENUNGGU') throw Conflict(`Rujukan berstatus ${g.status}`);
    const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasien_id], conn);
    if (!p) throw BadRequest('Pasien tidak ditemukan');
    const pl = parse(g.payload);
    const rj = pl.rujukan;
    // Kode ICD-10 yang tidak dikenal master lokal tidak ditautkan (teks tetap dibawa).
    const icd = rj.diagnosa_kode ? await queryOne('SELECT kode FROM icd10 WHERE kode = ?', [rj.diagnosa_kode], conn) : null;
    const diagTeks = icd || !rj.diagnosa_kode ? rj.diagnosa_teks : `${rj.diagnosa_kode} ${rj.diagnosa_teks ?? ''}`.trim().slice(0, 255);
    const no = await nextDailyNo(conn, 'RJM');
    const ringkasan = [rj.ringkasan_klinis, rj.dokter_perujuk ? `Dokter perujuk: ${rj.dokter_perujuk}` : null, `No. rujukan asal: ${rj.no_rujukan_asal} (${g.mitra_kode})`]
      .filter(Boolean)
      .join('\n')
      .slice(0, 5000);
    const r = await query(
      `INSERT INTO rujukan (no_rujukan, arah, jenis, pasien_id, faskes_kode, faskes_nama, faskes_tipe, poli_tujuan, alasan, kompetensi_kelompok, diagnosa_kode, diagnosa_teks,
                            ringkasan_klinis, pemeriksaan_penunjang, terapi, kondisi_saat_dirujuk, transportasi, pendamping, tanggal_rujukan, no_rujukan_bpjs, status, created_by)
       VALUES (?, 'MASUK', ?, ?, ?, ?, 'FKRTL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DITERIMA', ?)`,
      [no, rj.jenis, pasien_id, g.mitra_kode, (g.mitra_nama ?? g.mitra_kode).slice(0, 150), rj.poli_tujuan, rj.alasan, rj.kompetensi_kelompok, icd ? rj.diagnosa_kode : null, diagTeks,
        ringkasan, rj.pemeriksaan_penunjang, rj.terapi, rj.kondisi_saat_dirujuk, rj.transportasi, rj.pendamping, rj.tanggal_rujukan || formatDateTime(), rj.no_rujukan_bpjs, user.id],
      conn,
    );
    await query(
      `UPDATE grup_rujukan SET status = 'DITERIMA', rujukan_id = ?, diputuskan_oleh = ?, diputuskan_at = NOW(), alasan = NULL,
              kirim_jenis = 'STATUS', kirim_status = 'MENUNGGU', kirim_percobaan = 0, kirim_berikut_at = NOW(), kirim_galat = NULL WHERE id = ?`,
      [r.insertId, user.id, id],
      conn,
    );
    return { rujukan_id: r.insertId, no_rujukan: no };
  });
  const h = await kirimPesan(id, { requestId: req.id });
  return { ...out, terkirim: h.ok };
}

async function ubahStatusLokal(id, arah, status, alasan, user, req) {
  await transaction(async (conn) => {
    const g = await queryOne('SELECT * FROM grup_rujukan WHERE id = ? AND arah = ? FOR UPDATE', [id, arah], conn);
    if (!g) throw NotFound('Rujukan grup');
    if (g.status !== 'MENUNGGU') throw Conflict(`Rujukan berstatus ${g.status}`);
    if (arah === 'KELUAR' && g.kirim_jenis === 'RUJUKAN' && g.kirim_status !== 'TERKIRIM') {
      // Belum pernah sampai ke tujuan → cukup batalkan lokal, tidak ada pesan yang perlu dikirim.
      await query("UPDATE grup_rujukan SET status = 'BATAL', alasan = ?, diputuskan_oleh = ?, diputuskan_at = NOW(), kirim_status = NULL, kirim_jenis = NULL WHERE id = ?", [alasan, user.id, id], conn);
      return;
    }
    await query(
      `UPDATE grup_rujukan SET status = ?, alasan = ?, diputuskan_oleh = ?, diputuskan_at = NOW(),
              kirim_jenis = 'STATUS', kirim_status = 'MENUNGGU', kirim_percobaan = 0, kirim_berikut_at = NOW(), kirim_galat = NULL WHERE id = ?`,
      [status, alasan, user.id, id],
      conn,
    );
  });
  const g = await queryOne('SELECT kirim_status FROM grup_rujukan WHERE id = ?', [id]);
  if (g.kirim_status !== 'MENUNGGU') return { terkirim: true };
  const h = await kirimPesan(id, { requestId: req.id });
  return { terkirim: h.ok };
}

export const tolak = (id, alasan, user, req) => ubahStatusLokal(id, 'MASUK', 'DITOLAK', alasan, user, req);
export const batal = (id, alasan, user, req) => ubahStatusLokal(id, 'KELUAR', 'BATAL', alasan, user, req);

export async function kirimUlang(id, { requestId }) {
  const r = await query("UPDATE grup_rujukan SET kirim_status = 'MENUNGGU', kirim_percobaan = 0, kirim_berikut_at = NOW() WHERE id = ? AND kirim_status = 'GAGAL'", [id]);
  if (!r.affectedRows) throw Conflict('Hanya pesan berstatus GAGAL yang dapat dikirim ulang');
  return kirimPesan(id, { requestId });
}

// ---- Pengiriman (outbox) --------------------------------------------------------------------
/** Kirim pesan tertunda satu baris grup_rujukan. Tidak melempar. */
export async function kirimPesan(id, { requestId = null } = {}) {
  const g = await queryOne('SELECT * FROM grup_rujukan WHERE id = ?', [id]);
  if (!g || g.kirim_status !== 'MENUNGGU') return { ok: g?.kirim_status === 'TERKIRIM' };
  try {
    const konf = await bacaKonfigurasi();
    const sendiri = kodeSimpul(konf);
    if (!sendiri) throw new AppError(409, 'GRUP_BUKAN_SIMPUL', 'Instalasi ini bukan simpul layanan grup lagi');
    const payload = parse(g.payload);
    let jawaban = null;
    if (konf.peran === 'ANGGOTA') {
      if (g.kirim_jenis === 'RUJUKAN') await panggilHub({ method: 'POST', path: '/hub/rujukan', body: { uid: g.uid, tujuan_kode: g.mitra_kode, payload }, requestId });
      else jawaban = await panggilHub({ method: 'POST', path: '/hub/rujukan/status', body: { uid: g.uid, status: g.status, alasan: g.alasan ?? null }, requestId });
    } else {
      // HUB sebagai simpul: kirim langsung ke anggota mitra.
      const a = await queryOne("SELECT * FROM grup_anggota WHERE kode = ? AND status = 'AKTIF'", [g.mitra_kode]);
      if (!a) throw new AppError(409, 'GRUP_MITRA_TIDAK_AKTIF', `RS ${g.mitra_kode} tidak aktif di grup`);
      if (g.kirim_jenis === 'RUJUKAN') {
        await panggilAnggota(a, { method: 'POST', path: '/anggota/rujukan/masuk', body: { uid: g.uid, asal_kode: sendiri, asal_nama: konf.nama_rs, payload }, requestId }, konf);
        await query("INSERT IGNORE INTO grup_rujukan_rute (uid, asal_kode, tujuan_kode, status) VALUES (?, ?, ?, 'MENUNGGU')", [g.uid, sendiri, a.kode]);
      } else {
        jawaban = await panggilAnggota(a, { method: 'POST', path: '/anggota/rujukan/status', body: { uid: g.uid, status: g.status, alasan: g.alasan ?? null }, requestId }, konf);
        await query("UPDATE grup_rujukan_rute SET status = ? WHERE uid = ? AND status = 'MENUNGGU'", [g.status, g.uid]);
      }
    }
    // Mitra sudah memutuskan lebih dulu (balapan batal ↔ terima): catat & ikuti keputusan RS tujuan.
    let catatan = null;
    if (jawaban?.diabaikan && jawaban.status && jawaban.status !== g.status) {
      catatan = `Mitra sudah berstatus ${jawaban.status} sebelum pesan ini diterima`;
      if (g.arah === 'KELUAR' && g.status === 'BATAL' && ['DITERIMA', 'DITOLAK'].includes(jawaban.status)) {
        await query('UPDATE grup_rujukan SET status = ? WHERE id = ?', [jawaban.status, id]);
      }
    }
    await query("UPDATE grup_rujukan SET kirim_status = 'TERKIRIM', terkirim_at = NOW(), kirim_galat = ?, kirim_percobaan = kirim_percobaan + 1 WHERE id = ?", [catatan, id]);
    return { ok: true };
  } catch (err) {
    const n = Number(g.kirim_percobaan) + 1;
    await query(
      `UPDATE grup_rujukan SET kirim_percobaan = ?, kirim_galat = ?, kirim_status = IF(? >= ?, 'GAGAL', 'MENUNGGU'),
              kirim_berikut_at = DATE_ADD(NOW(), INTERVAL ? MINUTE) WHERE id = ?`,
      [n, String(err.message).slice(0, 500), n, MAKS_PERCOBAAN, tunda(n), id],
    );
    return { ok: false, galat: err.message };
  }
}

export async function pekerjaOutbox() {
  const rows = await query("SELECT id FROM grup_rujukan WHERE kirim_status = 'MENUNGGU' AND kirim_berikut_at <= NOW() ORDER BY id LIMIT 50");
  let ok = 0;
  for (const r of rows) if ((await kirimPesan(r.id)).ok) ok += 1;
  return { diproses: rows.length, terkirim: ok };
}

// ---- Penerimaan di simpul (M2M) -----------------------------------------------------------
/** Simpan rujukan MASUK (idempoten per uid). */
export async function simpanMasuk({ uid, asal_kode, asal_nama, payload }, konf) {
  if (asal_kode === kodeSimpul(konf)) throw BadRequest('Asal rujukan tidak boleh RS ini sendiri');
  await query(
    "INSERT IGNORE INTO grup_rujukan (uid, arah, mitra_kode, mitra_nama, payload, status) VALUES (?, 'MASUK', ?, ?, ?, 'MENUNGGU')",
    [uid, asal_kode, asal_nama, JSON.stringify(payload)],
  );
  const g = await queryOne("SELECT id, mitra_kode FROM grup_rujukan WHERE uid = ? AND arah = 'MASUK'", [uid]);
  if (g.mitra_kode !== asal_kode) throw Conflict('UID rujukan sudah dipakai RS lain');
  return { diterima: true, id: g.id };
}

/**
 * Terapkan status dari mitra: KELUAR menerima DITERIMA/DITOLAK (dari tujuan), MASUK menerima BATAL (dari asal).
 * Status hanya berubah bila masih MENUNGGU; selain itu diabaikan (idempoten, tanpa galat agar tidak diulang).
 */
export async function terapkanStatusMasuk({ uid, status, alasan }) {
  const arah = status === 'BATAL' ? 'MASUK' : 'KELUAR';
  return transaction(async (conn) => {
    const g = await queryOne('SELECT * FROM grup_rujukan WHERE uid = ? AND arah = ? FOR UPDATE', [uid, arah], conn);
    if (!g) throw NotFound('Rujukan grup');
    if (g.status !== 'MENUNGGU') return { diabaikan: true, status: g.status };
    await query('UPDATE grup_rujukan SET status = ?, alasan = ?, diputuskan_at = NOW() WHERE id = ?', [status, alasan ?? null, g.id], conn);
    if (arah === 'KELUAR' && g.rujukan_id) {
      // Rujukan lokal sumber: DIKIRIM → DITERIMA/DITOLAK (aturan transisi modules/rujukan).
      await query("UPDATE rujukan SET status = ?, alasan_status = ? WHERE id = ? AND status = 'DIKIRIM'", [status, alasan ? `RS grup ${g.mitra_kode}: ${alasan}`.slice(0, 255) : `Dijawab RS grup ${g.mitra_kode}`, g.rujukan_id], conn);
    }
    return { diabaikan: false, status };
  });
}

/** HUB: relai rujukan dari anggota asal ke tujuan (tanpa menyimpan isi). */
export async function relaiRujukan(asal, { uid, tujuan_kode, payload }, { requestId }) {
  const konf = await bacaKonfigurasi();
  if (tujuan_kode === asal.kode) throw BadRequest('Tujuan tidak boleh RS asal');
  const rute = await queryOne('SELECT * FROM grup_rujukan_rute WHERE uid = ?', [uid]);
  if (rute && (rute.asal_kode !== asal.kode || rute.tujuan_kode !== tujuan_kode)) throw Conflict('UID rujukan sudah dipakai');
  if (konf.ikut_layanan && tujuan_kode === konf.kode_rs) {
    await simpanMasuk({ uid, asal_kode: asal.kode, asal_nama: asal.nama, payload }, konf);
  } else {
    const tujuan = await queryOne("SELECT * FROM grup_anggota WHERE kode = ? AND status = 'AKTIF'", [tujuan_kode]);
    if (!tujuan) throw new AppError(422, 'VALIDATION_ERROR', 'RS tujuan bukan anggota aktif grup', { tujuan_kode: 'Tidak aktif / tidak dikenal' });
    await panggilAnggota(tujuan, { method: 'POST', path: '/anggota/rujukan/masuk', body: { uid, asal_kode: asal.kode, asal_nama: asal.nama, payload }, requestId }, konf);
  }
  await query("INSERT IGNORE INTO grup_rujukan_rute (uid, asal_kode, tujuan_kode, status) VALUES (?, ?, ?, 'MENUNGGU')", [uid, asal.kode, tujuan_kode]);
  return { diteruskan: true };
}

/** HUB: relai status. Hanya TUJUAN boleh DITERIMA/DITOLAK, hanya ASAL boleh BATAL. */
export async function relaiStatus(pengirim, { uid, status, alasan }, { requestId }) {
  const konf = await bacaKonfigurasi();
  const rute = await queryOne('SELECT * FROM grup_rujukan_rute WHERE uid = ?', [uid]);
  if (!rute) throw NotFound('Rute rujukan');
  let target;
  if (status === 'BATAL') {
    if (rute.asal_kode !== pengirim.kode) throw Forbidden('Hanya RS asal yang dapat membatalkan rujukan');
    target = rute.tujuan_kode;
  } else {
    if (rute.tujuan_kode !== pengirim.kode) throw Forbidden('Hanya RS tujuan yang dapat menjawab rujukan');
    target = rute.asal_kode;
  }
  let hasil;
  if (konf.ikut_layanan && target === konf.kode_rs) hasil = await terapkanStatusMasuk({ uid, status, alasan });
  else {
    const a = await queryOne("SELECT * FROM grup_anggota WHERE kode = ? AND status = 'AKTIF'", [target]);
    if (!a) throw new AppError(409, 'GRUP_MITRA_TIDAK_AKTIF', `RS ${target} tidak aktif di grup`);
    hasil = await panggilAnggota(a, { method: 'POST', path: '/anggota/rujukan/status', body: { uid, status, alasan: alasan ?? null }, requestId }, konf);
  }
  if (!hasil?.diabaikan) await query("UPDATE grup_rujukan_rute SET status = ? WHERE uid = ? AND status = 'MENUNGGU'", [status, uid]);
  return hasil;
}

