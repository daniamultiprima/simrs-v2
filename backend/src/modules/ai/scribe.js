/**
 * N3-02 — AI SCRIBE & DRAF RINGKASAN PULANG.
 *
 * (a) Scribe: PERSETUJUAN perekaman (pasien/wali, dicatat: siapa, metode, saksi, versi penjelasan) →
 *     unggah/rekam audio (webm/ogg/wav/mp3/m4a, maks 25 MB, magic bytes diperiksa, disimpan PRIVAT di
 *     uploads/private/ai-audio dengan nama acak) → transkripsi (STT on-premise/penyedia, gerbang DPIA) →
 *     audio DIHAPUS segera (retensi 0 jam, bawaan) atau oleh pekerja `ai-retensi` setelah retensi →
 *     draf SOAP (LLM, transkrip tersamar) → ditampilkan di form CPPT sebagai ISIAN yang wajib ditinjau.
 * (b) Ringkasan pulang: konteks kunjungan (CPPT, diagnosis, tindakan, penunjang, obat — tersamar) → draf
 *     isian Resume Medis (indikasi_rawat, ringkasan_riwayat, perjalanan_penyakit, kondisi_pulang,
 *     instruksi_pulang) → diisikan ke form Resume Medis, disimpan dokter lewat alur asesmen biasa.
 * Draf TIDAK PERNAH disimpan ke RME secara otomatis; status draf (DITERAPKAN/DIBUANG) hanya untuk evaluasi.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { query, queryOne } from '../../db/pool.js';
import { env } from '../../config/env.js';
import { AppError, BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { formatDateTime } from '../../utils/date.js';
import { konteksKunjungan } from './konteks.js';
import { getPengaturanAi, panggilLlm, transkripsi } from './gerbang.js';
import { parseJsonLonggar, samarkanTeks } from './pseudonim.js';

export const PENJELASAN_REKAM_VERSI = '2026-11-v1';
export const PENJELASAN_REKAM =
  'Percakapan konsultasi akan direkam suaranya untuk dibuatkan transkrip & draf catatan medis secara otomatis oleh sistem AI ' +
  'rumah sakit. Rekaman suara dihapus setelah transkripsi sesuai kebijakan retensi RS; transkrip & draf ditinjau dan diperbaiki dokter ' +
  'sebelum menjadi rekam medis. Identitas (nama, NIK, No. RM, alamat) disamarkan sebelum diproses. Pasien boleh menolak atau ' +
  'mencabut persetujuan kapan saja tanpa memengaruhi pelayanan (UU 27/2022 Ps. 20–22; UU 17/2023 hak pasien atas kerahasiaan).';

const AUDIO_DIR = path.resolve(env.UPLOAD_DIR, 'private', 'ai-audio');
export const MAKS_AUDIO_MB = 25;

/** Kenali audio dari isi berkas (bukan dari nama/klaim browser). */
export function jenisAudio(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { mime: 'audio/webm', ext: '.webm' };
  if (buf.subarray(0, 4).toString('latin1') === 'OggS') return { mime: 'audio/ogg', ext: '.ogg' };
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WAVE') return { mime: 'audio/wav', ext: '.wav' };
  if (buf.subarray(0, 3).toString('latin1') === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { mime: 'audio/mpeg', ext: '.mp3' };
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp') return { mime: 'audio/mp4', ext: '.m4a' };
  return null;
}

async function hapusAudioFisik(rel) {
  if (!rel) return;
  const full = path.resolve(AUDIO_DIR, path.basename(rel));
  if (!full.startsWith(AUDIO_DIR + path.sep)) return;
  await fs.rm(full, { force: true });
}

/** Hapus audio satu transkripsi (berkas + tandai). Idempoten. */
export async function hapusAudio(trId) {
  const t = await queryOne('SELECT id, audio_path FROM ai_transkripsi WHERE id = ?', [trId]);
  if (!t?.audio_path) return false;
  await hapusAudioFisik(t.audio_path);
  await query('UPDATE ai_transkripsi SET audio_path = NULL, audio_dihapus_at = NOW() WHERE id = ? AND audio_path IS NOT NULL', [trId]);
  return true;
}

// ---- Persetujuan perekaman -------------------------------------------------------------------
export async function persetujuanAktif(kunjunganId) {
  return query(
    `SELECT p.*, u.nama AS dicatat_nama FROM ai_persetujuan_rekam p LEFT JOIN pengguna u ON u.id = p.dicatat_by
      WHERE p.kunjungan_id = ? AND p.dicabut_at IS NULL ORDER BY p.id DESC`,
    [kunjunganId],
  );
}

export async function catatPersetujuan(k, b, userId) {
  if (b.pemberi === 'WALI' && !b.hubungan) throw ValidationError({ hubungan: 'Hubungan wali dengan pasien wajib diisi' });
  if (b.metode === 'LISAN_DISAKSIKAN' && !b.saksi) throw ValidationError({ saksi: 'Persetujuan lisan wajib disaksikan — isi nama saksi' });
  const r = await query(
    `INSERT INTO ai_persetujuan_rekam (kunjungan_id, pasien_id, pemberi, nama_pemberi, hubungan, metode, saksi, penjelasan_versi, dicatat_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [k.id, k.pasien_id, b.pemberi, b.nama_pemberi, b.pemberi === 'WALI' ? b.hubungan : null, b.metode, b.saksi ?? null, PENJELASAN_REKAM_VERSI, userId],
  );
  return queryOne('SELECT * FROM ai_persetujuan_rekam WHERE id = ?', [r.insertId]);
}

/** Cabut persetujuan → audio yang masih tersimpan dari persetujuan tsb dihapus seketika. */
export async function cabutPersetujuan(id, alasan, userId) {
  const p = await queryOne('SELECT * FROM ai_persetujuan_rekam WHERE id = ?', [id]);
  if (!p) throw NotFound('Persetujuan perekaman');
  if (p.dicabut_at) throw Conflict('Persetujuan sudah dicabut');
  await query('UPDATE ai_persetujuan_rekam SET dicabut_at = NOW(), dicabut_by = ?, alasan_cabut = ? WHERE id = ?', [userId, alasan, id]);
  const sisa = await query('SELECT id FROM ai_transkripsi WHERE persetujuan_id = ? AND audio_path IS NOT NULL', [id]);
  for (const t of sisa) await hapusAudio(t.id);
  return { ...p, audio_dihapus: sisa.length };
}

// ---- Transkripsi -----------------------------------------------------------------------------
/**
 * @param {import('express').Request} req
 * @param {{ k:object, persetujuanId:number, file:{ buffer:Buffer, size:number, originalname?:string } }} p
 */
export async function prosesAudio(req, { k, persetujuanId, file }) {
  if (!file?.buffer?.length) throw BadRequest('Berkas audio wajib diunggah');
  const jenis = jenisAudio(file.buffer);
  if (!jenis) throw BadRequest('Isi berkas bukan audio yang didukung (webm, ogg, wav, mp3, m4a)');
  const p = await queryOne('SELECT id, kunjungan_id, dicabut_at FROM ai_persetujuan_rekam WHERE id = ?', [persetujuanId]);
  if (!p || Number(p.kunjungan_id) !== Number(k.id)) throw ValidationError({ persetujuan_id: 'Persetujuan perekaman untuk kunjungan ini tidak ditemukan' });
  if (p.dicabut_at) throw Conflict('Persetujuan perekaman sudah dicabut — audio tidak boleh diproses');

  const peng = await getPengaturanAi();
  await fs.mkdir(AUDIO_DIR, { recursive: true });
  const nama = `${crypto.randomBytes(16).toString('hex')}${jenis.ext}`;
  await fs.writeFile(path.join(AUDIO_DIR, nama), file.buffer, { flag: 'wx' });
  const ins = await query(
    'INSERT INTO ai_transkripsi (kunjungan_id, persetujuan_id, audio_path, audio_mime, audio_ukuran, status, dibuat_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [k.id, persetujuanId, nama, jenis.mime, file.size ?? file.buffer.length, 'DIPROSES', req.user.id],
  );
  const trId = ins.insertId;
  const retensiJam = Number(peng.retensi_audio_jam) || 0;
  try {
    const r = await transkripsi(req, { fitur: 'SCRIBE', kunjunganId: k.id, buffer: file.buffer, mime: jenis.mime, namaFile: `rekaman${jenis.ext}` });
    if (!r.teks) throw new AppError(422, 'AI_TRANSKRIP_KOSONG', 'Transkrip kosong — tidak ada ucapan yang dikenali pada rekaman');
    await query(
      "UPDATE ai_transkripsi SET status = 'SELESAI', teks = ?, durasi_detik = ?, panggilan_id = ?, audio_hapus_at = ? WHERE id = ?",
      [r.teks.slice(0, 200_000), r.durasiDetik, r.panggilanId, formatDateTime(new Date(Date.now() + retensiJam * 3_600_000)), trId],
    );
  } catch (err) {
    await query("UPDATE ai_transkripsi SET status = 'GAGAL', galat = ?, audio_hapus_at = NOW() WHERE id = ?", [String(err.message).slice(0, 500), trId]);
    await hapusAudio(trId); // gagal → audio tidak dipertahankan (unggah ulang bila perlu)
    throw err;
  }
  if (retensiJam === 0) await hapusAudio(trId);
  return getTranskripsi(trId);
}

export async function getTranskripsi(id) {
  const t = await queryOne(
    `SELECT id, kunjungan_id, persetujuan_id, audio_mime, audio_ukuran, audio_hapus_at, audio_dihapus_at, (audio_path IS NOT NULL) AS audio_tersimpan,
            durasi_detik, status, galat, teks, created_at FROM ai_transkripsi WHERE id = ?`,
    [id],
  );
  if (!t) throw NotFound('Transkripsi');
  t.audio_tersimpan = Boolean(Number(t.audio_tersimpan));
  return t;
}

// ---- Draf SOAP --------------------------------------------------------------------------------
const SOAP_KEYS = ['subjective', 'objective', 'assessment', 'plan'];
export function promptSoap() {
  return [
    'Anda adalah asisten dokumentasi klinis di rumah sakit Indonesia. Dari transkrip percakapan konsultasi dokter–pasien,',
    'susun DRAF catatan CPPT format SOAP dalam Bahasa Indonesia baku yang ringkas dan faktual.',
    'Hanya tuliskan hal yang benar-benar disebut di transkrip; jangan menambah diagnosis, obat, dosis, atau hasil pemeriksaan',
    'yang tidak disebut. Bila suatu bagian tidak dibahas, isi string kosong. Jangan menulis identitas orang (nama, nomor).',
    'Keluarkan HANYA JSON: {"subjective":"","objective":"","assessment":"","plan":"","catatan":"hal yang perlu dikonfirmasi dokter"}',
  ].join('\n');
}

const teksField = (v, maks = 5000) => (typeof v === 'string' ? v.trim().slice(0, maks) : Array.isArray(v) ? v.map(String).join('\n').trim().slice(0, maks) : '');

export async function draftSoap(req, { k, transkripsiId }) {
  const t = await getTranskripsi(transkripsiId);
  if (Number(t.kunjungan_id) !== Number(k.id)) throw ValidationError({ transkripsi_id: 'Transkrip bukan milik kunjungan ini' });
  if (t.status !== 'SELESAI' || !t.teks) throw Conflict('Transkrip belum tersedia');
  const ctx = await konteksKunjungan(k.id, { sertakanCppt: false });
  const pesan = `Konteks: ${ctx.teks.split('\n\n').slice(0, 2).join(' ')}\n\nTranskrip percakapan (identitas disamarkan):\n${samarkanTeks(t.teks, ctx.identitas)}`;
  const r = await panggilLlm(req, { fitur: 'SCRIBE', kunjunganId: k.id, system: promptSoap(), pesan, identitas: ctx.identitas, json: true });
  const j = parseJsonLonggar(r.teks);
  if (!j) throw new AppError(502, 'AI_KELUARAN_TIDAK_VALID', 'Keluaran AI tidak dapat dibaca (bukan JSON). Coba lagi.');
  const isi = Object.fromEntries(SOAP_KEYS.map((key) => [key, teksField(j[key])]));
  if (!SOAP_KEYS.some((key) => isi[key])) throw new AppError(422, 'AI_DRAF_KOSONG', 'AI tidak menghasilkan isi SOAP dari transkrip ini');
  isi.catatan_ai = teksField(j.catatan, 1000);
  return simpanDraf({ jenis: 'SOAP', kunjunganId: k.id, transkripsiId, panggilanId: r.panggilanId, isi, userId: req.user.id });
}

// ---- Draf ringkasan pulang -------------------------------------------------------------------
export const RESUME_KEYS = ['indikasi_rawat', 'ringkasan_riwayat', 'perjalanan_penyakit', 'kondisi_pulang', 'instruksi_pulang'];
export function promptRingkasan() {
  return [
    'Anda adalah asisten dokumentasi klinis rumah sakit di Indonesia. Dari data kunjungan berikut, susun DRAF resume medis /',
    'ringkasan pulang dalam Bahasa Indonesia baku, ringkas, faktual. Hanya gunakan data yang tersedia; jangan mengarang hasil,',
    'obat, atau rencana. Bila data tidak cukup untuk suatu bagian, isi string kosong. Jangan menulis identitas orang (nama, nomor).',
    'Keluarkan HANYA JSON: {"indikasi_rawat":"","ringkasan_riwayat":"","perjalanan_penyakit":"","kondisi_pulang":"",',
    '"instruksi_pulang":"obat pulang, diet, aktivitas, tanda bahaya, kapan kontrol","catatan":"data yang kurang / perlu dikonfirmasi"}',
  ].join('\n');
}

export async function draftRingkasan(req, { k }) {
  const ctx = await konteksKunjungan(k.id, { sertakanKode: false, sertakanCppt: true });
  const r = await panggilLlm(req, { fitur: 'RINGKASAN_PULANG', kunjunganId: k.id, system: promptRingkasan(), pesan: `Data kunjungan (identitas disamarkan):\n${ctx.teks}`, identitas: ctx.identitas, json: true });
  const j = parseJsonLonggar(r.teks);
  if (!j) throw new AppError(502, 'AI_KELUARAN_TIDAK_VALID', 'Keluaran AI tidak dapat dibaca (bukan JSON). Coba lagi.');
  const isi = Object.fromEntries(RESUME_KEYS.map((key) => [key, teksField(j[key])]));
  if (!RESUME_KEYS.some((key) => isi[key])) throw new AppError(422, 'AI_DRAF_KOSONG', 'AI tidak menghasilkan isi ringkasan — data kunjungan mungkin belum cukup');
  isi.catatan_ai = teksField(j.catatan, 1000);
  return simpanDraf({ jenis: 'RINGKASAN_PULANG', kunjunganId: k.id, transkripsiId: null, panggilanId: r.panggilanId, isi, userId: req.user.id });
}

async function simpanDraf({ jenis, kunjunganId, transkripsiId, panggilanId, isi, userId }) {
  const r = await query('INSERT INTO ai_draf (jenis, kunjungan_id, transkripsi_id, panggilan_id, isi, dibuat_by) VALUES (?, ?, ?, ?, ?, ?)', [jenis, kunjunganId, transkripsiId, panggilanId, JSON.stringify(isi), userId]);
  return getDraf(r.insertId);
}

export async function getDraf(id) {
  const d = await queryOne('SELECT * FROM ai_draf WHERE id = ?', [id]);
  if (!d) throw NotFound('Draf AI');
  if (typeof d.isi === 'string') d.isi = JSON.parse(d.isi);
  return d;
}

export async function ubahStatusDraf(id, status) {
  const d = await getDraf(id);
  if (d.status !== 'DRAF') throw Conflict(`Draf sudah ${d.status === 'DITERAPKAN' ? 'diterapkan' : 'dibuang'}`);
  await query("UPDATE ai_draf SET status = ?, diputus_at = NOW() WHERE id = ? AND status = 'DRAF'", [status, id]);
  return getDraf(id);
}

// ---- Pekerja retensi -------------------------------------------------------------------------
/** Hapus audio lewat retensi, transkripsi macet (> 1 jam DIPROSES), prompt lewat retensi. */
export async function jalankanRetensi() {
  const peng = await getPengaturanAi();
  const jatuhTempo = await query('SELECT id FROM ai_transkripsi WHERE audio_path IS NOT NULL AND (audio_hapus_at <= NOW() OR (status = \'DIPROSES\' AND created_at < NOW() - INTERVAL 1 HOUR)) LIMIT 500');
  for (const t of jatuhTempo) await hapusAudio(t.id);
  await query("UPDATE ai_transkripsi SET status = 'GAGAL', galat = 'Proses terhenti (melewati 1 jam)' WHERE status = 'DIPROSES' AND created_at < NOW() - INTERVAL 1 HOUR");
  const prompt = await query('UPDATE ai_panggilan SET prompt = NULL WHERE prompt IS NOT NULL AND created_at < NOW() - INTERVAL ? DAY', [Number(peng.retensi_prompt_hari) || 30]);
  return { audio_dihapus: jatuhTempo.length, prompt_dihapus: prompt.affectedRows ?? 0 };
}
