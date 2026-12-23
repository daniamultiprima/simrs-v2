/**
 * TANDA TANGAN ELEKTRONIK TERSERTIFIKASI — logika bisnis.
 *
 * Alur:  unggah PDF (resume/ringkasan pulang/surat …) ─▶ MENUNGGU (penanda tangan ditetapkan)
 *        ─▶ penanda tangan memasukkan passphrase ─▶ PSrE ─▶ DITANDATANGANI (PDF baru disimpan)
 *                                                        └▶ GAGAL (pesan PSrE; bisa diulang)
 * PDF asli tidak pernah ditimpa; hash SHA-256 asli & hasil disimpan sehingga salinan yang
 * beredar dapat dicek keasliannya (/tte/verifikasi) bahkan tanpa koneksi ke PSrE.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict, Forbidden, NotFound, AppError } from '../../core/errors.js';
import { getIntegrasi, requireIntegrasi } from '../../core/integrasi.js';
import { storeFile } from '../../core/files.js';
import { emitEvent } from '../../core/events.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { getAdapter } from './tte.adapters.js';

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const PRIVATE_DIR = path.resolve(env.UPLOAD_DIR, 'private');

async function bacaLampiran(id) {
  const row = await queryOne('SELECT * FROM lampiran WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Berkas');
  const full = path.resolve(PRIVATE_DIR, row.path);
  if (!full.startsWith(PRIVATE_DIR + path.sep)) throw BadRequest('Path tidak valid');
  return { row, buf: await fs.readFile(full) };
}
export { bacaLampiran };

const COLS = `d.*, p.no_rm, p.nama AS pasien_nama, k.no_registrasi, pt.nama AS penandatangan_nama, pb.nama AS pembuat_nama`;
const FROM = `tte_dokumen d
  LEFT JOIN pasien p ON p.id = d.pasien_id
  LEFT JOIN kunjungan k ON k.id = d.kunjungan_id
  LEFT JOIN pengguna pt ON pt.id = d.penandatangan_id
  LEFT JOIN pengguna pb ON pb.id = d.created_by`;

export async function get(id) {
  const row = await queryOne(`SELECT ${COLS} FROM ${FROM} WHERE d.id = ?`, [id]);
  if (!row) throw NotFound('Dokumen TTE');
  return row;
}

export async function list({ status, penandatanganId, q, page = 1, limit = 50 }) {
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('d.status IN (?)');
    params.push(String(status).split(','));
  }
  if (penandatanganId) {
    where.push('d.penandatangan_id = ?');
    params.push(penandatanganId);
  }
  if (q) {
    where.push('(d.judul LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const w = where.join(' AND ');
  const [rows, total] = await Promise.all([
    query(`SELECT ${COLS} FROM ${FROM} WHERE ${w} ORDER BY FIELD(d.status,'MENUNGGU','GAGAL','PROSES','DITANDATANGANI','DIBATALKAN'), d.id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]),
    queryOne(`SELECT COUNT(*) AS n FROM ${FROM} WHERE ${w}`, params),
  ]);
  return { rows, total: Number(total.n) };
}

/** Unggah PDF untuk ditandatangani. */
export async function unggah({ file, jenis, judul, kunjungan_id, pasien_id, penandatangan_id, ref_tabel, ref_id }, user) {
  if (!file || file.mimetype !== 'application/pdf') throw BadRequest('Unggah berkas PDF');
  let pasienId = pasien_id ?? null;
  if (kunjungan_id) {
    const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [kunjungan_id]);
    if (!k) throw NotFound('Kunjungan');
    if (pasienId && Number(pasienId) !== Number(k.pasien_id)) throw BadRequest('Kunjungan bukan milik pasien tersebut');
    pasienId = k.pasien_id;
  }
  const signer = await queryOne(
    'SELECT u.id, t.nik FROM pengguna u LEFT JOIN tte_penanda_tangan t ON t.pengguna_id = u.id AND t.aktif = 1 WHERE u.id = ? AND u.aktif = 1',
    [penandatangan_id],
  );
  if (!signer) throw BadRequest('Penanda tangan tidak ditemukan / tidak aktif');
  if (!signer.nik) throw BadRequest('NIK sertifikat penanda tangan belum didaftarkan (menu TTE → Penanda Tangan)');
  const lamp = await storeFile({ file, entitas: 'tte_dokumen', entitasId: 0, keterangan: `TTE asli: ${judul}`, userId: user.id, folder: 'tte' });
  const r = await query(
    `INSERT INTO tte_dokumen (jenis, judul, pasien_id, kunjungan_id, ref_tabel, ref_id, lampiran_asli_id, hash_asli, penandatangan_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [jenis, judul, pasienId, kunjungan_id ?? null, ref_tabel ?? null, ref_id ?? null, lamp.id, sha256(file.buffer), penandatangan_id, user.id],
  );
  await query('UPDATE lampiran SET entitas_id = ? WHERE id = ?', [r.insertId, lamp.id]);
  return get(r.insertId);
}

/** Tanda tangani dokumen (hanya oleh penanda tangan yang ditetapkan). */
export async function tandaTangani(id, passphrase, user) {
  const d = await get(id);
  if (Number(d.penandatangan_id) !== Number(user.id)) throw Forbidden('Dokumen ini ditujukan untuk penanda tangan lain');
  if (!['MENUNGGU', 'GAGAL', 'PROSES'].includes(d.status)) throw Conflict('Dokumen sudah ditandatangani / dibatalkan');
  const cfg = await requireIntegrasi('TTE');
  const signer = await queryOne('SELECT nik, provider FROM tte_penanda_tangan WHERE pengguna_id = ? AND aktif = 1', [user.id]);
  if (!signer) throw BadRequest('NIK sertifikat Anda belum didaftarkan');
  const provider = String(cfg.konfigurasi.provider || signer.provider || 'BSRE').toUpperCase();
  const { buf } = await bacaLampiran(d.lampiran_asli_id);
  if (sha256(buf) !== d.hash_asli) throw new AppError(409, 'INTEGRITAS', 'Berkas asli berubah sejak diunggah — unggah ulang dokumen');
  const s = await getAllSettings();
  // Klaim atomik: klik/Enter ganda atau dua tab tidak boleh menandatangani dua kali di PSrE.
  // Baris PROSES yang macet > 5 menit (proses mati) boleh diklaim ulang.
  const klaim = await query(
    `UPDATE tte_dokumen SET status = 'PROSES', pesan = NULL
      WHERE id = ? AND (status IN ('MENUNGGU','GAGAL') OR (status = 'PROSES' AND updated_at < NOW() - INTERVAL 5 MINUTE))`,
    [id],
  );
  if (!klaim.affectedRows) throw Conflict('Dokumen sedang diproses penandatanganan — tunggu sebentar lalu muat ulang');
  try {
    const hasil = await getAdapter(provider).sign({
      pdf: buf,
      nik: signer.nik,
      passphrase,
      alasan: `${d.jenis === 'RESUME_MEDIS' ? 'Resume medis' : 'Dokumen'} ${d.judul}`.slice(0, 120),
      lokasi: s.dokumen?.kota_ttd || s.rumah_sakit?.nama || null,
      cfg,
      penggunaId: user.id,
    });
    const lamp = await storeFile({
      file: { buffer: hasil.pdf, mimetype: 'application/pdf', size: hasil.pdf.length, originalname: `${d.judul.replace(/[^\w.-]+/g, '_').slice(0, 80)}_ttd.pdf` },
      entitas: 'tte_dokumen',
      entitasId: d.id,
      keterangan: `TTE ${provider}: ${d.judul}`,
      userId: user.id,
      folder: 'tte',
    });
    await query(
      "UPDATE tte_dokumen SET status = 'DITANDATANGANI', lampiran_ttd_id = ?, hash_ttd = ?, provider = ?, id_dokumen_psre = ?, pesan = NULL, ditandatangani_at = NOW() WHERE id = ?",
      [lamp.id, sha256(hasil.pdf), provider, hasil.idDokumen ? String(hasil.idDokumen).slice(0, 100) : null, id],
    );
  } catch (err) {
    await query("UPDATE tte_dokumen SET status = 'GAGAL', provider = ?, pesan = ? WHERE id = ?", [provider, String(err.message).slice(0, 500), id]);
    throw err;
  }
  // Resume/ringkasan pulang ber-TTE → otomatis menjadi berkas klaim resume_medis (modules/klaim-elektronik).
  emitEvent('tte.ditandatangani', { dokumenId: id, kunjunganId: d.kunjungan_id ?? null, jenis: d.jenis });
  return get(id);
}

export async function batalkan(id, alasan) {
  const d = await get(id);
  if (!['MENUNGGU', 'GAGAL'].includes(d.status)) throw Conflict('Dokumen yang sudah ditandatangani tidak bisa dibatalkan');
  await query("UPDATE tte_dokumen SET status = 'DIBATALKAN', pesan = ? WHERE id = ?", [alasan, id]);
  return get(id);
}

/**
 * Verifikasi PDF: (1) cocokkan hash dengan dokumen yang diterbitkan RS ini,
 * (2) bila integrasi TTE aktif, minta PSrE memeriksa tanda tangan & sertifikat.
 */
export async function verifikasi(buf, penggunaId) {
  const hash = sha256(buf);
  const lokal = await queryOne(
    `SELECT d.id, d.judul, d.jenis, d.status, d.ditandatangani_at, d.provider, pt.nama AS penandatangan_nama
       FROM tte_dokumen d LEFT JOIN pengguna pt ON pt.id = d.penandatangan_id WHERE d.hash_ttd = ? LIMIT 1`,
    [hash],
  );
  const cfg = await getIntegrasi('TTE');
  let psre = null;
  if (cfg.aktif) {
    try {
      psre = await getAdapter(cfg.konfigurasi.provider).verify({ pdf: buf, cfg, penggunaId });
    } catch (err) {
      psre = { galat: err.message };
    }
  }
  return { hash, terdaftar: Boolean(lokal), dokumen: lokal, psre, integrasi_aktif: cfg.aktif };
}

// ---- Penanda tangan (pengguna → NIK sertifikat) -------------------------------------
export const listPenandaTangan = () =>
  query(
    `SELECT u.id AS pengguna_id, u.nama, u.username, t.nik, t.provider, t.status_psre, t.dicek_at, COALESCE(t.aktif, 0) AS aktif
       FROM pengguna u LEFT JOIN tte_penanda_tangan t ON t.pengguna_id = u.id
      WHERE u.aktif = 1 AND (t.pengguna_id IS NOT NULL) ORDER BY u.nama`,
  );

export async function simpanPenandaTangan({ pengguna_id, nik, provider, aktif }) {
  const u = await queryOne('SELECT id FROM pengguna WHERE id = ?', [pengguna_id]);
  if (!u) throw NotFound('Pengguna');
  await query(
    `INSERT INTO tte_penanda_tangan (pengguna_id, nik, provider, aktif) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE nik = VALUES(nik), provider = VALUES(provider), aktif = VALUES(aktif), status_psre = NULL, dicek_at = NULL`,
    [pengguna_id, nik, provider, aktif ? 1 : 0],
  );
}

export async function cekStatus(penggunaId, adminId) {
  const t = await queryOne('SELECT * FROM tte_penanda_tangan WHERE pengguna_id = ?', [penggunaId]);
  if (!t) throw NotFound('Penanda tangan');
  const cfg = await requireIntegrasi('TTE');
  const r = await getAdapter(cfg.konfigurasi.provider || t.provider).status({ nik: t.nik, cfg, penggunaId: adminId });
  await query('UPDATE tte_penanda_tangan SET status_psre = ?, dicek_at = NOW() WHERE pengguna_id = ?', [`${r.aktif ? 'AKTIF' : 'TIDAK AKTIF'}: ${r.pesan}`.slice(0, 120), penggunaId]);
  return r;
}
