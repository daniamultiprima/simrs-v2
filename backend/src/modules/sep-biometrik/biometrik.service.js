/**
 * GERBANG BIOMETRIK SEP (P1-12).
 *
 * Aturan BPJS Kesehatan (2025–2026): SEP diterbitkan setelah peserta divalidasi biometrik
 * (sidik jari / FRISTA pengenalan wajah) pada hari pelayanan — rawat inap untuk peserta ≥ 17 tahun
 * yang sadar sejak 24-02-2025, rawat jalan bertahap per poli sesuai surat kantor cabang; monev
 * kepatuhan biometrik FKRTL oleh BPJS (2026). Status dicek ke VClaim
 *   GET /SEP/FingerPrint/Peserta/{noKartu}/TglPelayanan/{yyyy-MM-dd}
 *   → response { kode: "1" (sudah validasi) | "0", status: "<pesan>" }
 * Validasi alternatif (pertanyaan acak) memakai /SEP/FingerPrint/randomquestion & randomanswer.
 *
 * Mode (Pengaturan → `sep_biometrik`):
 *   NONAKTIF   → tidak dicek (tetap dicatat sebagai TIDAK_WAJIB untuk laporan)
 *   PERINGATAN → SEP tetap terbit, keputusan PERINGATAN tercatat (bawaan)
 *   BLOKIR     → SEP ditolak (409 BIOMETRIK_BELUM) kecuali petugas mengisi alasan pengecualian
 * Setiap upaya penerbitan dicatat di `sep_biometrik` (tanpa hapus) → laporan kepatuhan harian per loket.
 */
import { query, queryOne } from '../../db/pool.js';
import { AppError, BadRequest } from '../../core/errors.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { vclaim, seg } from '../bpjs/bpjs.client.js';
import { hitungUmur } from '../../utils/date.js';

export const KUNCI = 'sep_biometrik';
export const DEFAULT = { mode: 'PERINGATAN', wajib_ri: true, wajib_rj: false, poli_rj: [], umur_min: 17, kecuali_igd: true };

/** Alasan pengecualian yang boleh didokumentasikan petugas. */
export const ALASAN = {
  TIDAK_SADAR: 'Pasien tidak sadar / kondisi kritis',
  GAWAT_DARURAT: 'Kegawatdaruratan medis',
  DISABILITAS: 'Disabilitas — sidik jari & wajah tidak dapat dibaca',
  GANGGUAN_JIWA: 'Gangguan jiwa / kognitif berat',
  BAYI_ANAK: 'Bayi / anak di bawah usia wajib biometrik',
  ALAT_GANGGUAN: 'Alat FRISTA / sidik jari atau layanan VClaim gangguan',
  PENGAJUAN_BPJS: 'Sudah diajukan penjaminan (pengajuan SEP finger print) ke BPJS',
  VALIDASI_ALTERNATIF: 'Validasi alternatif (pertanyaan acak) berhasil',
  LAINNYA: 'Lainnya (jelaskan)',
};

export async function getPengaturan() {
  const row = await queryOne('SELECT nilai FROM pengaturan WHERE kunci = ?', [KUNCI]);
  const v = typeof row?.nilai === 'string' ? JSON.parse(row.nilai) : row?.nilai;
  return { ...DEFAULT, ...(v ?? {}) };
}
export async function setPengaturan(nilai, userId) {
  await query('INSERT INTO pengaturan (kunci, nilai, is_publik, updated_by) VALUES (?, ?, 0, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)', [KUNCI, JSON.stringify(nilai), userId]);
}

/**
 * Apakah SEP ini wajib biometrik menurut aturan RS? (fungsi murni, diuji)
 * @param {{ jns:'1'|'2', poli?:string, umur?:number|null }} p
 */
export function wajibBiometrik(pg, { jns, poli = '', umur = null }) {
  if (pg.mode === 'NONAKTIF') return false;
  if (umur != null && umur < Number(pg.umur_min ?? 0)) return false;
  if (jns === '1') return Boolean(pg.wajib_ri);
  const p = String(poli ?? '').toUpperCase();
  if (pg.kecuali_igd && p === 'IGD') return false;
  if (!pg.wajib_rj) return false;
  const daftar = (pg.poli_rj ?? []).map((x) => String(x).toUpperCase());
  return daftar.length === 0 || daftar.includes(p);
}

/** Keputusan gerbang (fungsi murni, diuji). */
export function putuskan(pg, { wajib, status, pengecualian }) {
  if (!wajib) return 'TIDAK_WAJIB';
  if (status === 'VALID') return 'LOLOS';
  if (pengecualian?.alasan_kode) return 'PENGECUALIAN';
  return pg.mode === 'BLOKIR' ? 'DIBLOKIR' : 'PERINGATAN';
}

export function cekPengecualian(p) {
  if (!p?.alasan_kode) return null;
  if (!ALASAN[p.alasan_kode]) throw BadRequest('Alasan pengecualian biometrik tidak dikenal');
  const teks = String(p.alasan_teks ?? '').trim();
  if (p.alasan_kode === 'LAINNYA' && teks.length < 10) throw BadRequest('Jelaskan alasan pengecualian (minimal 10 karakter)');
  return { alasan_kode: p.alasan_kode, alasan_teks: teks.slice(0, 255) || null };
}

/** Status biometrik dari VClaim. */
export async function statusVclaim(noKartu, tgl, penggunaId) {
  const v = await getIntegrasi('BPJS_VCLAIM');
  if (!v.aktif) return { status: 'GAGAL_CEK', pesan: 'Bridging VClaim belum aktif' };
  try {
    const { response } = await vclaim('GET', `/SEP/FingerPrint/Peserta/${seg(noKartu)}/TglPelayanan/${seg(tgl)}`, undefined, penggunaId);
    return { status: String(response?.kode) === '1' ? 'VALID' : 'BELUM', pesan: response?.status ? String(response.status).slice(0, 255) : null };
  } catch (err) {
    return { status: 'GAGAL_CEK', pesan: String(err.message).slice(0, 255) };
  }
}

async function konteks({ kunjunganId, noKartu, tglSep }) {
  const k = kunjunganId
    ? await queryOne('SELECT k.id, k.pasien_id, k.unit_id, p.tanggal_lahir FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?', [kunjunganId])
    : await queryOne('SELECT NULL AS id, p.id AS pasien_id, NULL AS unit_id, p.tanggal_lahir FROM pasien p WHERE p.no_bpjs = ? LIMIT 1', [noKartu]);
  const umur = k?.tanggal_lahir ? hitungUmur(String(k.tanggal_lahir).slice(0, 10), new Date(`${tglSep}T12:00:00`)).tahun : null;
  return { kunjunganId: k?.id ?? null, pasienId: k?.pasien_id ?? null, unitId: k?.unit_id ?? null, umur };
}

/** Pratinjau untuk form SEP (tanpa dicatat). */
export async function cek({ kunjunganId, noKartu, tglSep, jnsPelayanan, poliTujuan }, user) {
  const pg = await getPengaturan();
  const ktx = await konteks({ kunjunganId, noKartu, tglSep });
  const wajib = wajibBiometrik(pg, { jns: jnsPelayanan, poli: poliTujuan, umur: ktx.umur });
  const st = wajib ? await statusVclaim(noKartu, tglSep, user.id) : { status: 'TIDAK_DICEK', pesan: null };
  return { mode: pg.mode, wajib, umur: ktx.umur, ...st, keputusan_tanpa_alasan: putuskan(pg, { wajib, status: st.status }), alasan: ALASAN };
}

/**
 * Jalankan gerbang sebelum POST /SEP/2.0/insert. Mencatat log; melempar 409 bila diblokir.
 * @returns {Promise<{ logId:number, keputusan:string, status:string, pesan:string|null, peringatan:string|null }>}
 */
export async function gerbang({ kunjunganId, noKartu, tglSep, jnsPelayanan, poliTujuan, pengecualian }, user) {
  const pg = await getPengaturan();
  const ktx = await konteks({ kunjunganId, noKartu, tglSep });
  const wajib = wajibBiometrik(pg, { jns: jnsPelayanan, poli: poliTujuan, umur: ktx.umur });
  const st = wajib ? await statusVclaim(noKartu, tglSep, user.id) : { status: 'TIDAK_DICEK', pesan: null };
  const alasan = st.status === 'VALID' ? null : cekPengecualian(pengecualian);
  const keputusan = putuskan(pg, { wajib, status: st.status, pengecualian: alasan });
  const r = await query(
    `INSERT INTO sep_biometrik (kunjungan_id, pasien_id, unit_id, no_kartu, tgl_pelayanan, jns_pelayanan, poli_bpjs, umur, wajib, status_biometrik, pesan_bpjs, mode, keputusan, alasan_kode, alasan_teks, pengguna_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [ktx.kunjunganId, ktx.pasienId, ktx.unitId, noKartu, tglSep, jnsPelayanan, String(poliTujuan ?? '').slice(0, 10) || null, ktx.umur, wajib ? 1 : 0, st.status, st.pesan, pg.mode, keputusan, alasan?.alasan_kode ?? null, alasan?.alasan_teks ?? null, user.id],
  );
  if (keputusan === 'DIBLOKIR') {
    throw new AppError(409, 'BIOMETRIK_BELUM', `Peserta belum validasi biometrik (sidik jari / FRISTA) hari ini${st.pesan ? `: ${st.pesan}` : ''}. Arahkan pasien ke alat biometrik, atau isi alasan pengecualian.`, {
      status_biometrik: st.status,
      alasan: ALASAN,
    });
  }
  return {
    logId: r.insertId,
    keputusan,
    status: st.status,
    pesan: st.pesan,
    peringatan: keputusan === 'PERINGATAN' ? `SEP terbit tanpa validasi biometrik (${st.status === 'GAGAL_CEK' ? 'status tidak dapat dicek' : 'belum validasi'}) — tercatat di laporan kepatuhan.` : null,
  };
}

export async function catatNoSep(logId, noSep) {
  if (logId) await query('UPDATE sep_biometrik SET no_sep = ? WHERE id = ?', [noSep, logId]);
}

// ---- Laporan kepatuhan -----------------------------------------------------------------------
const WHERE = "(b.no_sep IS NOT NULL OR b.keputusan = 'DIBLOKIR') AND b.created_at >= ? AND b.created_at < DATE_ADD(?, INTERVAL 1 DAY)";
const AGREGAT = `COUNT(*) AS total, SUM(b.wajib) AS wajib, SUM(b.keputusan = 'LOLOS') AS valid, SUM(b.keputusan = 'PENGECUALIAN') AS pengecualian,
                 SUM(b.keputusan = 'PERINGATAN') AS peringatan, SUM(b.keputusan = 'DIBLOKIR') AS diblokir`;
const angka = (r) => {
  const o = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v ?? 0]));
  const w = Number(o.wajib) || 0;
  return { ...o, total: Number(o.total) || 0, wajib: w, valid: Number(o.valid) || 0, pengecualian: Number(o.pengecualian) || 0, peringatan: Number(o.peringatan) || 0, diblokir: Number(o.diblokir) || 0, kepatuhan: w ? Math.round(((Number(o.valid) + Number(o.pengecualian)) / w) * 1000) / 10 : null };
};

export async function laporan({ dari, sampai }) {
  const p = [dari, sampai];
  const [[ringkas], perHari, perLoket, perAlasan] = await Promise.all([
    query(`SELECT ${AGREGAT} FROM sep_biometrik b WHERE ${WHERE}`, p),
    query(`SELECT DATE_FORMAT(b.created_at, '%Y-%m-%d') AS tanggal, ${AGREGAT} FROM sep_biometrik b WHERE ${WHERE} GROUP BY tanggal ORDER BY tanggal`, p),
    query(
      `SELECT b.pengguna_id, u.nama AS petugas, un.nama AS unit, ${AGREGAT} FROM sep_biometrik b LEFT JOIN pengguna u ON u.id = b.pengguna_id LEFT JOIN unit un ON un.id = b.unit_id
        WHERE ${WHERE} GROUP BY b.pengguna_id, u.nama, un.nama ORDER BY total DESC`,
      p,
    ),
    query(`SELECT b.alasan_kode, COUNT(*) AS n FROM sep_biometrik b WHERE ${WHERE} AND b.alasan_kode IS NOT NULL GROUP BY b.alasan_kode ORDER BY n DESC`, p),
  ]);
  return {
    periode: { dari, sampai },
    ringkas: angka(ringkas ?? {}),
    per_hari: perHari.map(angka),
    per_loket: perLoket.map(angka),
    per_alasan: perAlasan.map((r) => ({ alasan_kode: r.alasan_kode, label: ALASAN[r.alasan_kode] ?? r.alasan_kode, n: Number(r.n) })),
  };
}

const samarKartu = (s) => (s ? `${String(s).slice(0, 4)}*****${String(s).slice(-4)}` : s);
export async function daftar({ dari, sampai, keputusan, page = 1, limit = 50 }) {
  const where = [WHERE];
  const params = [dari, sampai];
  if (keputusan) {
    where.push('b.keputusan = ?');
    params.push(keputusan);
  }
  const w = where.join(' AND ');
  const [rows, total] = await Promise.all([
    query(
      `SELECT b.id, b.created_at, b.no_kartu, b.no_sep, b.jns_pelayanan, b.poli_bpjs, b.umur, b.wajib, b.status_biometrik, b.pesan_bpjs, b.mode, b.keputusan, b.alasan_kode, b.alasan_teks,
              p.nama AS pasien_nama, p.no_rm, u.nama AS petugas, un.nama AS unit
         FROM sep_biometrik b LEFT JOIN pasien p ON p.id = b.pasien_id LEFT JOIN pengguna u ON u.id = b.pengguna_id LEFT JOIN unit un ON un.id = b.unit_id
        WHERE ${w} ORDER BY b.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, (page - 1) * limit],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM sep_biometrik b WHERE ${w}`, params),
  ]);
  return { rows: rows.map((r) => ({ ...r, no_kartu: samarKartu(r.no_kartu), alasan_label: r.alasan_kode ? ALASAN[r.alasan_kode] ?? r.alasan_kode : null })), total: Number(total.n) };
}
