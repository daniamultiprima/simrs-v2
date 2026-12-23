/**
 * DATA LAYAR INFORMASI PUBLIK (TV / signage).
 *
 * ATURAN PRIVASI (wajib dijaga setiap fungsi di file ini):
 *  - Tidak pernah mengembalikan nama pasien, NIK, No. RM, alamat, diagnosis.
 *  - Antrean/farmasi hanya nomor tiket (kode antrean) — inisial pasien hanya bila
 *    admin mengaktifkan "farmasi_inisial", dan dihitung di server (nama tidak dikirim).
 *  - Kamar & IGD hanya angka agregat.
 *  - Keterangan bebas (mis. alasan cuti dokter) TIDAK ditampilkan, hanya status.
 */
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { BadRequest } from '../../core/errors.js';
import { zx } from '../../core/crud.js';
import { assertUrlAman } from '../../core/url-guard.js';
import { formatDate, formatDateTime, hariIso } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { hitungKetersediaan } from '../siranap/module.js';
import { SQL_JENIS_RAWAT } from '../rawat-inap/jenis-unit.js';

// =============================================================================
// KONSTANTA & SKEMA
// =============================================================================

/** Jenis layar yang tersedia (juga nilai kolom layar_profil.jenis). */
export const JENIS_LAYAR = ['antrean', 'farmasi', 'jadwal-dokter', 'kamar', 'informasi', 'igd', 'gabungan'];
/** Panel yang bisa digabung dalam satu TV (/display/gabungan?panel=...). */
export const PANEL = ['antrean', 'farmasi', 'jadwal', 'kamar', 'informasi', 'igd'];
export const JENIS_SLIDE = ['PENGUMUMAN', 'EDUKASI', 'INFO_OBAT', 'TARIF', 'JAM_KUNJUNG', 'GAMBAR', 'VIDEO'];
export const WARNA_SLIDE = ['BRAND', 'INFO', 'SUKSES', 'PERINGATAN', 'BAHAYA'];

const HARI = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

/** Pengaturan umum layar (tabel layar_pengaturan, kunci "umum"). */
export const PENGATURAN_SCHEMA = z.object({
  teks_berjalan: z.string().trim().max(500).default(''),
  pengumuman_penting: z.string().trim().max(200).default('') /* pita merah di SEMUA layar; kosong = tidak tampil */,
  tema: z.enum(['gelap', 'terang', 'otomatis']).default('gelap'),
  interval_slide: z.coerce.number().int().min(5).max(120).default(12),
  interval_halaman: z.coerce.number().int().min(5).max(60).default(10) /* pergantian halaman daftar panjang */,
  jam_kunjung: z.string().trim().max(300).default('Siang 11.00–13.00 WIB · Sore 17.00–20.00 WIB'),
  suara_antrean: z.boolean().default(true),
  farmasi_inisial: z.boolean().default(false) /* tampilkan inisial pasien (mis. "B.S.") di layar farmasi */,
  kapasitas_igd: zx.numOr(0, z.number().int().min(0).max(500)) /* 0/kosong = tidak ditampilkan */,
  geser_antiburn: z.boolean().default(true) /* geser isi layar beberapa piksel berkala (cegah burn-in) */,
});

/** Opsi per TV (tabel layar_profil.opsi). Nilai kosong = ikut pengaturan umum / parameter URL. */
export const OPSI_SCHEMA = z.object({
  unit_ids: z.array(z.coerce.number().int().positive()).max(30).default([]),
  tema: z.enum(['', 'gelap', 'terang', 'otomatis']).default(''),
  interval_detik: zx.optNum(z.number().int().min(5).max(120)).default(null),
  panel: z.array(z.enum(PANEL)).max(4).default([]),
  jenis_antrean: z.enum(['POLI', 'ADMISI', 'KASIR']).default('POLI'),
  suara: z.boolean().default(true),
  teks: z.string().trim().max(300).default(''),
  skala: z.coerce.number().min(0.7).max(1.6).default(1),
  rentang: z.enum(['hari', 'minggu']).default('hari'),
});

export const KODE_PROFIL_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** Hanya gambar hasil unggahan aman (folder publik layar/branding, nama acak). */
export const GAMBAR_URL_RE = /^\/files\/public\/(layar|branding)\/[a-f0-9]{24}\.(png|jpg|webp|svg)$/;

// =============================================================================
// UTIL MURNI (diuji tanpa database)
// =============================================================================

/** "1,2,x,3" → [1,2,3] (maks 30, unik). */
export function parseIds(s) {
  if (!s) return [];
  const out = String(s)
    .split(',')
    .map((v) => Number(v.trim()))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  return [...new Set(out)].slice(0, 30);
}

/** Inisial aman dari nama: "budi santoso" → "B.S." (maks 3 huruf). */
export function inisial(nama) {
  const parts = String(nama ?? '')
    .replace(/[^A-Za-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3);
  return parts.length ? `${parts.map((p) => p[0].toUpperCase()).join('.')}.` : '';
}

/**
 * Status realtime jadwal praktik dokter hari ini.
 * @param {{ kehadiran?: string|null, jamMulai: string, jamSelesai: string, sekarang: string, sisa: number }} p
 *   jam dalam format "HH:MM" (zona waktu RS)
 * @returns {'PRAKTIK'|'BELUM_HADIR'|'BELUM_MULAI'|'CUTI'|'TIDAK_PRAKTIK'|'PENUH'|'SELESAI'}
 */
export function statusJadwal({ kehadiran, jamMulai, jamSelesai, sekarang, sisa }) {
  if (kehadiran === 'CUTI' || kehadiran === 'DINAS_LUAR') return 'CUTI';
  if (kehadiran === 'TIDAK_PRAKTIK') return 'TIDAK_PRAKTIK';
  if (sekarang >= jamSelesai) return 'SELESAI';
  if (sisa <= 0) return 'PENUH';
  if (kehadiran === 'HADIR' || kehadiran === 'TERLAMBAT') return 'PRAKTIK';
  return sekarang < jamMulai ? 'BELUM_MULAI' : 'BELUM_HADIR';
}

/**
 * Normalisasi URL video slide → sumber yang aman diputar di TV.
 *  - YouTube (youtube.com/watch?v=, youtu.be/, /shorts/, /embed/) → embed youtube-nocookie
 *  - Berkas langsung https (.mp4 / .webm / .ogg)
 * @returns {{ tipe: 'youtube'|'file', src: string } | null}
 */
export function normalisasiVideo(raw) {
  if (!raw) return null;
  let u;
  try {
    u = new URL(String(raw).trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  const ID = /^[A-Za-z0-9_-]{11}$/;
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else {
      const m = u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/);
      id = m?.[1] ?? null;
    }
  }
  if (id !== null) {
    if (!ID.test(id)) return null;
    // Diputar otomatis tanpa suara & berulang (TV tidak punya kendali).
    return { tipe: 'youtube', src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&loop=1&playlist=${id}&controls=0&rel=0&modestbranding=1&playsinline=1` };
  }
  if (/\.(mp4|webm|ogg|ogv)$/i.test(u.pathname)) return { tipe: 'file', src: u.toString() };
  return null;
}

/** Validasi URL video saat disimpan admin (anti SSRF/host internal via core/url-guard). */
export async function validasiVideoUrl(raw) {
  if (!raw) return null;
  const v = normalisasiVideo(raw);
  if (!v) throw BadRequest('URL video harus https:// — tautan YouTube atau berkas .mp4 / .webm');
  if (v.tipe === 'file') await assertUrlAman(raw, { label: 'URL video', mode: 'PROD' });
  return String(raw).trim();
}

/** Apakah slide tampil pada waktu & layar tertentu. */
export function slideTampil(s, { layar, sekarang }) {
  if (!s.aktif || s.deleted_at) return false;
  if (s.mulai && String(s.mulai) > sekarang) return false;
  if (s.selesai && String(s.selesai) < sekarang) return false;
  const target = Array.isArray(s.layar) ? s.layar : null;
  if (layar && target && target.length && !target.includes(layar)) return false;
  return true;
}

const jamNow = () => formatDateTime().slice(11, 16);
const n = (v) => Number(v ?? 0);

// =============================================================================
// PENGATURAN & PROFIL
// =============================================================================

export async function getPengaturan() {
  const row = await queryOne("SELECT nilai FROM layar_pengaturan WHERE kunci = 'umum'");
  const parsed = PENGATURAN_SCHEMA.safeParse(row?.nilai ?? {});
  if (parsed.success) return parsed.data;
  // Data lama tidak valid → pakai default per field.
  const out = {};
  for (const [k, s] of Object.entries(PENGATURAN_SCHEMA.shape)) {
    const r = s.safeParse(row?.nilai?.[k]);
    out[k] = r.success ? r.data : s.parse(undefined);
  }
  return out;
}

export async function simpanPengaturan(data, userId) {
  await query(
    `INSERT INTO layar_pengaturan (kunci, nilai, updated_by) VALUES ('umum', ?, ?)
     ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)`,
    [JSON.stringify(data), userId],
  );
  return getPengaturan();
}

/** Profil layar publik berdasarkan kode (untuk TV). */
export async function profilPublik(kode) {
  if (!KODE_PROFIL_RE.test(kode)) return null;
  const r = await queryOne('SELECT kode, nama, jenis, opsi FROM layar_profil WHERE kode = ? AND aktif = 1', [kode]);
  if (!r) return null;
  const opsi = OPSI_SCHEMA.safeParse(r.opsi ?? {});
  return { kode: r.kode, nama: r.nama, jenis: r.jenis, opsi: opsi.success ? opsi.data : OPSI_SCHEMA.parse({}) };
}

// =============================================================================
// SLIDE / INFORMASI
// =============================================================================

/** Harga layanan (tarif umum / tanpa kelas yang berlaku hari ini). */
async function hargaLayanan(ids) {
  if (!ids.length) return new Map();
  const rows = await query(
    `SELECT l.id, l.nama,
            (SELECT t.total FROM tarif_layanan t WHERE t.layanan_id = l.id AND t.kelas_id IS NULL AND t.berlaku_mulai <= CURDATE()
              ORDER BY t.berlaku_mulai DESC LIMIT 1) AS harga
       FROM layanan l WHERE l.id IN (?) AND l.aktif = 1 AND l.deleted_at IS NULL`,
    [ids],
  );
  return new Map(rows.map((r) => [Number(r.id), { nama: r.nama, harga: r.harga == null ? null : Number(r.harga) }]));
}

/** Bentuk slide yang aman untuk layar publik. */
export function slidePublik(s, harga = new Map()) {
  const data = s.data && typeof s.data === 'object' ? s.data : {};
  let tarif = null;
  if (s.jenis === 'TARIF') {
    const dariMaster = (Array.isArray(data.layanan_ids) ? data.layanan_ids : [])
      .map((id) => harga.get(Number(id)))
      .filter((h) => h && h.harga != null)
      .map((h) => ({ nama: h.nama, harga: h.harga, keterangan: null }));
    const manual = (Array.isArray(data.baris) ? data.baris : []).map((b) => ({ nama: String(b.nama ?? ''), harga: b.harga == null ? null : Number(b.harga), keterangan: b.keterangan ?? null }));
    tarif = [...dariMaster, ...manual].slice(0, 40);
  }
  return {
    id: s.id,
    judul: s.judul,
    jenis: s.jenis,
    isi: s.isi ?? '',
    gambar_url: s.gambar_url && GAMBAR_URL_RE.test(s.gambar_url) ? s.gambar_url : null,
    video: normalisasiVideo(s.video_url),
    tarif,
    warna: s.warna,
    durasi_detik: n(s.durasi_detik) || 12,
  };
}

/** Data layar informasi: pengaturan publik + slide aktif untuk layar tertentu. */
export async function dataInfo(layar) {
  const [pengaturan, rows] = await Promise.all([
    getPengaturan(),
    query('SELECT * FROM layar_slide WHERE aktif = 1 AND deleted_at IS NULL ORDER BY urutan, id LIMIT 100'),
  ]);
  const sekarang = formatDateTime();
  const tampil = rows.filter((s) => slideTampil(s, { layar, sekarang }));
  const ids = [...new Set(tampil.flatMap((s) => (s.jenis === 'TARIF' && Array.isArray(s.data?.layanan_ids) ? s.data.layanan_ids.map(Number) : [])))].slice(0, 200);
  const harga = await hargaLayanan(ids);
  const { farmasi_inisial: _fi, kapasitas_igd: _k, ...publik } = pengaturan;
  return { pengaturan: publik, slides: tampil.map((s) => slidePublik(s, harga)), server_time: sekarang };
}

// =============================================================================
// KAMAR / TEMPAT TIDUR (angka sama dengan SIRANAP)
// =============================================================================

export async function dataKamar(unitIds) {
  const [rows, kelas, iso, last] = await Promise.all([
    hitungKetersediaan(unitIds.length ? unitIds : null),
    query('SELECT id, kode, nama, urutan FROM kelas'),
    query(
      `SELECT km.unit_id, km.kelas_id, COUNT(tt.id) AS total, SUM(tt.status = 'KOSONG') AS kosong
         FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id JOIN unit u ON u.id = km.unit_id
        WHERE km.is_isolasi = 1 AND tt.aktif = 1 AND km.aktif = 1 AND u.aktif = 1 AND u.jenis IN (${SQL_JENIS_RAWAT})
          ${unitIds.length ? 'AND u.id IN (?)' : ''}
        GROUP BY km.unit_id, km.kelas_id`,
      unitIds.length ? [unitIds] : [],
    ),
    queryOne(
      `SELECT MAX(tt.updated_at) AS t FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id JOIN unit u ON u.id = km.unit_id
        WHERE u.jenis IN (${SQL_JENIS_RAWAT}) ${unitIds.length ? 'AND u.id IN (?)' : ''}`,
      unitIds.length ? [unitIds] : [],
    ),
  ]);
  const kelasMap = new Map(kelas.map((k) => [Number(k.id), k]));
  const isoMap = new Map(iso.map((r) => [`${r.unit_id}-${r.kelas_id}`, { total: n(r.total), tersedia: n(r.kosong) }]));

  const ruang = new Map();
  const perKelas = new Map();
  const total = { total: 0, terisi: 0, tersedia: 0, disiapkan: 0 };
  for (const r of rows) {
    const k = kelasMap.get(Number(r.kelas_id));
    const i = isoMap.get(`${r.unit_id}-${r.kelas_id}`) ?? { total: 0, tersedia: 0 };
    const item = {
      kelas_id: r.kelas_id,
      kelas_kode: k?.kode ?? null,
      kelas_nama: r.kelas_nama,
      total: r.jumlah,
      terisi: r.terpakai,
      tersedia: r.kosong,
      disiapkan: r.prepare,
      dipesan: r.antrian,
      rusak: r.rusak,
      isolasi_total: i.total,
      isolasi_tersedia: i.tersedia,
    };
    if (!ruang.has(r.unit_id)) ruang.set(r.unit_id, { unit_id: r.unit_id, unit_nama: r.unit_nama, total: 0, terisi: 0, tersedia: 0, kelas: [] });
    const g = ruang.get(r.unit_id);
    g.kelas.push(item);
    g.total += item.total;
    g.terisi += item.terisi;
    g.tersedia += item.tersedia;

    const key = item.kelas_kode ?? item.kelas_nama;
    if (!perKelas.has(key)) perKelas.set(key, { kelas_kode: item.kelas_kode, kelas_nama: item.kelas_nama, urutan: n(k?.urutan), total: 0, terisi: 0, tersedia: 0, isolasi_tersedia: 0 });
    const pk = perKelas.get(key);
    pk.total += item.total;
    pk.terisi += item.terisi;
    pk.tersedia += item.tersedia;
    pk.isolasi_tersedia += item.isolasi_tersedia;

    total.total += item.total;
    total.terisi += item.terisi;
    total.tersedia += item.tersedia;
    total.disiapkan += item.disiapkan;
  }
  return {
    ruang: [...ruang.values()],
    per_kelas: [...perKelas.values()].sort((a, b) => a.urutan - b.urutan).map(({ urutan: _u, ...x }) => x),
    total,
    diperbarui: last?.t ?? null,
    server_time: formatDateTime(),
  };
}

// =============================================================================
// JADWAL DOKTER
// =============================================================================

/** Jadwal praktik HARI INI + status realtime + sisa kuota (termasuk kuota JKN). */
export async function jadwalHariIni(unitIds) {
  const tanggal = formatDate();
  const filter = unitIds.length ? 'AND j.unit_id IN (?)' : '';
  const rows = await query(
    `SELECT j.id AS jadwal_id, j.nakes_id, j.unit_id, u.nama AS unit_nama,
            NULLIF(${NAMA_NAKES_SQL('n')}, '') AS dokter_nama, n.spesialisasi,
            TIME_FORMAT(j.jam_mulai, '%H:%i') AS jam_mulai, TIME_FORMAT(j.jam_selesai, '%H:%i') AS jam_selesai,
            j.kuota, j.kuota_jkn,
            COALESCE(kh.status, kh0.status) AS kehadiran,
            TIME_FORMAT(COALESCE(kh.jam_datang, kh0.jam_datang), '%H:%i') AS jam_datang,
            (SELECT COUNT(*) FROM antrean a WHERE a.tanggal = ? AND a.jenis = 'POLI' AND a.unit_id = j.unit_id
                AND a.nakes_id = j.nakes_id AND a.status <> 'BATAL') AS terpakai,
            (SELECT COUNT(*) FROM antrean a WHERE a.tanggal = ? AND a.jenis = 'POLI' AND a.unit_id = j.unit_id
                AND a.nakes_id = j.nakes_id AND a.status <> 'BATAL' AND a.sumber = 'MOBILE_JKN') AS terpakai_jkn,
            (SELECT COUNT(*) FROM antrean a WHERE a.tanggal = ? AND a.jenis = 'POLI' AND a.unit_id = j.unit_id
                AND a.nakes_id = j.nakes_id AND a.status = 'MENUNGGU') AS menunggu,
            (SELECT a.kode FROM antrean a WHERE a.tanggal = ? AND a.jenis = 'POLI' AND a.unit_id = j.unit_id
                AND a.nakes_id = j.nakes_id AND a.status IN ('DIPANGGIL','DILAYANI') ORDER BY a.dipanggil_at DESC LIMIT 1) AS nomor_dilayani
       FROM jadwal_dokter j
       JOIN nakes n ON n.id = j.nakes_id AND n.aktif = 1 AND n.deleted_at IS NULL
       JOIN unit u ON u.id = j.unit_id AND u.aktif = 1 AND u.deleted_at IS NULL AND u.jenis = 'POLI'
       LEFT JOIN dokter_kehadiran kh  ON kh.nakes_id = j.nakes_id AND kh.unit_id = j.unit_id AND kh.tanggal = ?
       LEFT JOIN dokter_kehadiran kh0 ON kh0.nakes_id = j.nakes_id AND kh0.unit_id = 0 AND kh0.tanggal = ?
      WHERE j.hari = ? AND j.aktif = 1 ${filter}
      ORDER BY u.nama, j.jam_mulai, dokter_nama`,
    [tanggal, tanggal, tanggal, tanggal, tanggal, tanggal, hariIso(), ...(unitIds.length ? [unitIds] : [])],
  );
  const sekarang = jamNow();
  const poli = new Map();
  const ringkas = { total: 0, praktik: 0, cuti: 0 };
  for (const r of rows) {
    const sisa = Math.max(0, n(r.kuota) - n(r.terpakai));
    const status = statusJadwal({ kehadiran: r.kehadiran, jamMulai: r.jam_mulai, jamSelesai: r.jam_selesai, sekarang, sisa });
    if (!poli.has(r.unit_id)) poli.set(r.unit_id, { unit_id: r.unit_id, unit_nama: r.unit_nama, dokter: [] });
    poli.get(r.unit_id).dokter.push({
      jadwal_id: r.jadwal_id,
      nakes_id: r.nakes_id,
      nama: r.dokter_nama,
      spesialisasi: r.spesialisasi,
      jam_mulai: r.jam_mulai,
      jam_selesai: r.jam_selesai,
      jam_datang: ['HADIR', 'TERLAMBAT'].includes(r.kehadiran) ? r.jam_datang : null,
      status,
      kuota: n(r.kuota),
      sisa,
      kuota_jkn: n(r.kuota_jkn),
      sisa_jkn: Math.max(0, n(r.kuota_jkn) - n(r.terpakai_jkn)),
      menunggu: n(r.menunggu),
      nomor_dilayani: r.nomor_dilayani ?? null,
    });
    ringkas.total++;
    if (status === 'PRAKTIK' || status === 'PENUH') ringkas.praktik++;
    if (status === 'CUTI' || status === 'TIDAK_PRAKTIK') ringkas.cuti++;
  }
  return { tanggal, hari: HARI[hariIso()], poli: [...poli.values()], ringkas, server_time: formatDateTime() };
}

/** Jadwal 7 hari ke depan (mulai hari ini) + tanda cuti/tidak praktik per tanggal. */
export async function jadwalMingguan(unitIds) {
  const filter = unitIds.length ? 'AND j.unit_id IN (?)' : '';
  const hariIni = new Date();
  const tanggalList = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(hariIni.getFullYear(), hariIni.getMonth(), hariIni.getDate() + i);
    return { tanggal: formatDate(d), hari: hariIso(d) };
  });
  const [rows, libur] = await Promise.all([
    query(
      `SELECT j.hari, j.nakes_id, j.unit_id, u.nama AS unit_nama, NULLIF(${NAMA_NAKES_SQL('n')}, '') AS dokter_nama, n.spesialisasi,
              TIME_FORMAT(j.jam_mulai, '%H:%i') AS jam_mulai, TIME_FORMAT(j.jam_selesai, '%H:%i') AS jam_selesai
         FROM jadwal_dokter j
         JOIN nakes n ON n.id = j.nakes_id AND n.aktif = 1 AND n.deleted_at IS NULL
         JOIN unit u ON u.id = j.unit_id AND u.aktif = 1 AND u.deleted_at IS NULL AND u.jenis = 'POLI'
        WHERE j.aktif = 1 ${filter}
        ORDER BY u.nama, j.jam_mulai`,
      unitIds.length ? [unitIds] : [],
    ),
    query(
      `SELECT nakes_id, unit_id, DATE_FORMAT(tanggal, '%Y-%m-%d') AS tanggal, status FROM dokter_kehadiran
        WHERE tanggal BETWEEN ? AND ? AND status IN ('CUTI','TIDAK_PRAKTIK','DINAS_LUAR')`,
      [tanggalList[0].tanggal, tanggalList[6].tanggal],
    ),
  ]);
  const liburSet = new Map(libur.map((l) => [`${l.nakes_id}|${l.unit_id}|${l.tanggal}`, l.status]));
  const hari = tanggalList.map(({ tanggal, hari: h }) => ({
    tanggal,
    hari: HARI[h],
    jadwal: rows
      .filter((r) => Number(r.hari) === h)
      .map((r) => {
        const st = liburSet.get(`${r.nakes_id}|${r.unit_id}|${tanggal}`) ?? liburSet.get(`${r.nakes_id}|0|${tanggal}`) ?? null;
        return {
          unit_id: r.unit_id,
          unit_nama: r.unit_nama,
          nama: r.dokter_nama,
          spesialisasi: r.spesialisasi,
          jam_mulai: r.jam_mulai,
          jam_selesai: r.jam_selesai,
          libur: st ? (st === 'TIDAK_PRAKTIK' ? 'TIDAK_PRAKTIK' : 'CUTI') : null,
        };
      }),
  }));
  return { hari, server_time: formatDateTime() };
}

// =============================================================================
// FARMASI (status resep per nomor antrean)
// =============================================================================

export async function dataFarmasi(unitIds, { tampilInisial = false } = {}) {
  const tanggal = formatDate();
  const filter = unitIds.length ? 'AND r.depo_id IN (?)' : '';
  const rows = await query(
    `SELECT r.id, r.status, r.is_cito, r.depo_id, u.nama AS depo_nama, a.kode, a.nomor, a.status AS antrean_status,
            a.dipanggil_at, a.loket, r.waktu_resep, r.waktu_siap, r.waktu_serah,
            EXISTS(SELECT 1 FROM resep_item ri WHERE ri.resep_id = r.id AND ri.racikan_grup IS NOT NULL) AS racikan
            ${tampilInisial ? ', COALESCE(p.nama, r.nama_pembeli) AS _nama' : ''}
       FROM resep r
       JOIN antrean a ON a.id = r.antrean_id
       JOIN unit u ON u.id = r.depo_id
       ${tampilInisial ? 'LEFT JOIN pasien p ON p.id = r.pasien_id' : ''}
      WHERE a.tanggal = ? AND r.status IN ('DIKIRIM','DITELAAH','DISIAPKAN','DISERAHKAN') ${filter}
      ORDER BY a.nomor`,
    [tanggal, ...(unitIds.length ? [unitIds] : [])],
  );
  const item = (r) => ({
    id: r.id,
    kode: r.kode,
    depo_id: r.depo_id,
    depo_nama: r.depo_nama,
    racikan: Boolean(n(r.racikan)),
    cito: Boolean(n(r.is_cito)),
    dipanggil: r.antrean_status === 'DIPANGGIL',
    loket: r.loket ?? null,
    inisial: tampilInisial ? inisial(r._nama) || null : null,
    waktu: (r.status === 'DISERAHKAN' ? r.waktu_serah : r.status === 'DISIAPKAN' ? r.waktu_siap : r.waktu_resep) ?? r.waktu_resep,
  });
  // Satu nomor antrean bisa memuat >1 resep (mis. dua resep dari satu kunjungan) — layar pasien
  // menampilkan NOMOR, jadi tiap nomor cukup sekali per kelompok (sebelumnya "R-013" tampil dobel).
  const unik = (xs) => {
    const lihat = new Set();
    return xs.filter((r) => { const k = `${r.depo_id}|${r.kode}`; return lihat.has(k) ? false : lihat.add(k); });
  };
  const diproses = unik(rows.filter((r) => r.status === 'DIKIRIM' || r.status === 'DITELAAH'));
  const siap = unik(rows.filter((r) => r.status === 'DISIAPKAN'));
  const semuaSelesai = unik(rows.filter((r) => r.status === 'DISERAHKAN').sort((a, b) => String(b.waktu_serah).localeCompare(String(a.waktu_serah))));
  const selesai = semuaSelesai.slice(0, 8);

  // Estimasi waktu penyiapan rata-rata hari ini (menit), dipisah racikan / non-racikan.
  const durasi = (racik) => {
    const xs = rows
      .filter((r) => r.waktu_siap && Boolean(n(r.racikan)) === racik)
      .map((r) => (new Date(String(r.waktu_siap).replace(' ', 'T')) - new Date(String(r.waktu_resep).replace(' ', 'T'))) / 60_000)
      .filter((m) => m >= 0 && m < 600);
    return xs.length ? Math.round(xs.reduce((s, m) => s + m, 0) / xs.length) : null;
  };
  return {
    diproses: diproses.slice(0, 80).map(item),
    siap: siap.slice(0, 80).map(item),
    selesai: selesai.map(item),
    jumlah: { diproses: diproses.length, siap: siap.length, selesai: semuaSelesai.length },
    estimasi_menit: { non_racikan: durasi(false), racikan: durasi(true) },
    server_time: formatDateTime(),
  };
}

// =============================================================================
// IGD (angka agregat, tanpa identitas)
// =============================================================================

export async function dataIgd(kapasitas = 0) {
  const tanggal = formatDate();
  const [aktif, hariIni] = await Promise.all([
    query(
      `SELECT k.status, k.waktu_daftar, k.waktu_mulai,
              (SELECT t.level FROM triase t WHERE t.kunjungan_id = k.id ORDER BY t.waktu DESC, t.id DESC LIMIT 1) AS level
         FROM kunjungan k
        WHERE k.jenis = 'IGD' AND k.status IN ('MENUNGGU','TRIASE','DILAYANI') AND k.waktu_daftar >= NOW() - INTERVAL 3 DAY`,
    ),
    queryOne(
      `SELECT COUNT(*) AS total, SUM(status = 'SELESAI') AS selesai,
              AVG(CASE WHEN waktu_mulai IS NOT NULL AND waktu_mulai >= waktu_daftar THEN TIMESTAMPDIFF(MINUTE, waktu_daftar, waktu_mulai) END) AS rata_tunggu
         FROM kunjungan WHERE jenis = 'IGD' AND status <> 'BATAL' AND waktu_daftar >= ? AND waktu_daftar < ? + INTERVAL 1 DAY`,
      [tanggal, tanggal],
    ),
  ]);
  const triase = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, belum: 0 };
  let menunggu = 0;
  let dilayani = 0;
  for (const r of aktif) {
    const lv = n(r.level);
    if (lv >= 1 && lv <= 5) triase[lv]++;
    else triase.belum++;
    if (r.status === 'DILAYANI') dilayani++;
    else menunggu++;
  }
  const total = aktif.length;
  const rasio = kapasitas > 0 ? total / kapasitas : null;
  const kepadatan = rasio == null ? null : rasio >= 1 ? 'PENUH' : rasio >= 0.8 ? 'PADAT' : 'NORMAL';
  return {
    total,
    menunggu,
    dilayani,
    triase,
    kapasitas: kapasitas || null,
    kepadatan,
    hari_ini: { total: n(hariIni?.total), selesai: n(hariIni?.selesai), rata_tunggu_menit: hariIni?.rata_tunggu == null ? null : Math.round(Number(hariIni.rata_tunggu)) },
    server_time: formatDateTime(),
  };
}
