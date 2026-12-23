/**
 * Layanan data TUMBUH KEMBANG (tabel migrasi 808: tk_pengukuran, tk_skrining, tk_instrumen_item).
 * Perhitungan murni ada di ./zscore.js (antropometri WHO) dan ./skrining.rules.js (SDIDTK).
 */
import { query, queryOne } from '../../db/pool.js';
import { likeParam } from '../../core/http.js';
import { NotFound, ValidationError } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { HARI_PER_BULAN, INDIKATOR, UMUR_MAKS_BULAN, hitungAntropometri, umurBulanPenuh, umurHari } from './zscore.js';
import { labelKategori } from './kategori.js';
import { HASIL, JADWAL_KPSP, KELOMPOK_TDD, cekUmur, instrumenBerlaku, kelompokInstrumen, nilaiSkrining, umurBulanKpsp } from './skrining.rules.js';

const tgl = (v) => (v ? String(v).slice(0, 10) : null);

/** Identitas pasien anak + validasi dasar (ada, tanggal lahir & jenis kelamin terisi). */
export async function pasienAnak(pasienId, { wajibLengkap = true } = {}) {
  const p = await queryOne('SELECT id, no_rm, nama, jenis_kelamin, tanggal_lahir, nama_ibu FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasienId]);
  if (!p) throw ValidationError({ pasien_id: 'Pasien tidak ditemukan' });
  p.tanggal_lahir = tgl(p.tanggal_lahir);
  if (wajibLengkap && !p.tanggal_lahir) throw ValidationError({ pasien_id: 'Tanggal lahir pasien belum diisi — lengkapi data pasien dulu' });
  if (wajibLengkap && !['L', 'P'].includes(p.jenis_kelamin)) throw ValidationError({ pasien_id: 'Jenis kelamin pasien belum diisi — lengkapi data pasien dulu' });
  return p;
}

/** Pastikan kunjungan (bila ada) milik pasien. */
export async function cekKunjunganPasien(kunjunganId, pasienId) {
  if (!kunjunganId) return;
  const k = await queryOne('SELECT id, pasien_id FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (!k || Number(k.pasien_id) !== Number(pasienId)) throw ValidationError({ kunjungan_id: 'Kunjungan bukan milik pasien ini' });
}

/** Umur & saran untuk pasien pada tanggal tertentu. */
export function ringkasUmur(p, tanggal = formatDate()) {
  const hari = p.tanggal_lahir ? umurHari(p.tanggal_lahir, tanggal) : null;
  const bulan = p.tanggal_lahir ? umurBulanPenuh(p.tanggal_lahir, tanggal) : null;
  const bulanKpsp = p.tanggal_lahir ? umurBulanKpsp(p.tanggal_lahir, tanggal) : null;
  return {
    tanggal,
    umur_hari: hari,
    umur_bulan: bulan,
    umur_bulan_kpsp: bulanKpsp,
    anak: bulan !== null && bulan < UMUR_MAKS_BULAN,
    cara_ukur_disarankan: hari === null ? null : hari < 731 ? 'TERLENTANG' : 'BERDIRI',
    skrining_berlaku: bulan === null ? [] : instrumenBerlaku(bulan, bulanKpsp),
    kpsp_tepat_jadwal: bulanKpsp !== null && JADWAL_KPSP.includes(bulanKpsp),
  };
}

// =============================================================================
// PENGUKURAN
// =============================================================================
export const SELECT_UKUR = `
  SELECT t.*, n.nama AS petugas_nama, u.nama AS dicatat_nama, k.no_registrasi
    FROM tk_pengukuran t
    LEFT JOIN nakes n ON n.id = t.petugas_id
    LEFT JOIN pengguna u ON u.id = t.dicatat_oleh
    LEFT JOIN kunjungan k ON k.id = t.kunjungan_id`;

const KOLOM_UKUR = ['pasien_id', 'kunjungan_id', 'tanggal', 'umur_hari', 'jenis_kelamin', 'standar', 'bb_kg', 'pb_tb_cm', 'cara_ukur', 'pb_tb_koreksi_cm', 'lk_cm', 'lila_cm', 'edema', 'imt',
  'z_bb_u', 'z_tb_u', 'z_bb_tb', 'z_imt_u', 'z_lk_u', 'z_lila_u', 'kat_bb_u', 'kat_tb_u', 'kat_bb_tb', 'kat_imt_u', 'kat_lk_u', 'flag_z',
  'stunting', 'wasting', 'underweight', 'gizi_buruk', 'gizi_lebih', 'catatan', 'petugas_id'];

/** Hitung z-skor untuk isian pengukuran `d` (mutasi: menambah kolom hasil). Mengembalikan hasil lengkap. */
export function lengkapiPengukuran(d, p) {
  const hari = umurHari(p.tanggal_lahir, d.tanggal);
  if (hari === null) throw ValidationError({ tanggal: 'Tanggal ukur sebelum tanggal lahir pasien' });
  if (hari / HARI_PER_BULAN >= UMUR_MAKS_BULAN) throw ValidationError({ pasien_id: 'Standar pertumbuhan WHO hanya sampai umur 19 tahun' });
  const h = hitungAntropometri({ jenis_kelamin: p.jenis_kelamin, umur_hari: hari, bb_kg: d.bb_kg, pb_tb_cm: d.pb_tb_cm, cara_ukur: d.cara_ukur, lk_cm: d.lk_cm, lila_cm: d.lila_cm, edema: d.edema });
  d.umur_hari = hari;
  d.jenis_kelamin = p.jenis_kelamin;
  d.standar = h.standar;
  d.pb_tb_koreksi_cm = h.pb_tb_koreksi_cm;
  d.imt = h.imt;
  for (const k of INDIKATOR) d[`z_${k}`] = h.indikator[k]?.z ?? null;
  for (const k of ['bb_u', 'tb_u', 'bb_tb', 'imt_u', 'lk_u']) d[`kat_${k}`] = h.indikator[k]?.kategori?.kode ?? null;
  d.flag_z = INDIKATOR.filter((k) => h.indikator[k]?.flag).join(',') || null;
  for (const k of ['stunting', 'wasting', 'underweight', 'gizi_buruk', 'gizi_lebih']) d[k] = h.status[k] ? 1 : 0;
  d.edema = d.edema ? 1 : 0;
  return h;
}

/** Baris tersimpan + hasil hitung ulang (label kategori, peringatan) untuk tampilan. */
export function bentukPengukuran(r) {
  if (!r) return r;
  const h = hitungAntropometri({ jenis_kelamin: r.jenis_kelamin, umur_hari: r.umur_hari, bb_kg: r.bb_kg, pb_tb_cm: r.pb_tb_cm, cara_ukur: r.cara_ukur, lk_cm: r.lk_cm, lila_cm: r.lila_cm, edema: Boolean(Number(r.edema)) });
  return {
    ...r,
    tanggal: tgl(r.tanggal),
    umur_bulan: Math.round((Number(r.umur_hari) / HARI_PER_BULAN) * 100) / 100,
    kelompok: h.kelompok,
    indikator: h.indikator,
    peringatan: h.peringatan,
  };
}

export async function getPengukuran(id) {
  const r = await queryOne(`${SELECT_UKUR} WHERE t.id = ? AND t.deleted_at IS NULL`, [id]);
  if (!r) throw NotFound('Data pengukuran');
  return bentukPengukuran(r);
}

export async function seriPengukuran(pasienId) {
  return (await query(`${SELECT_UKUR} WHERE t.pasien_id = ? AND t.deleted_at IS NULL ORDER BY t.tanggal ASC, t.id ASC`, [pasienId])).map(bentukPengukuran);
}

const nilaiDb = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : (v ?? null));

export async function simpanPengukuranBaru(d, userId) {
  const cols = KOLOM_UKUR.filter((c) => d[c] !== undefined);
  const r = await query(`INSERT INTO tk_pengukuran (${cols.join(', ')}, dicatat_oleh) VALUES (${cols.map(() => '?').join(', ')}, ?)`, [...cols.map((c) => nilaiDb(d[c])), userId]);
  return r.insertId;
}

export async function ubahPengukuran(id, d) {
  const cols = KOLOM_UKUR.filter((c) => c !== 'pasien_id');
  await query(`UPDATE tk_pengukuran SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND deleted_at IS NULL`, [...cols.map((c) => nilaiDb(d[c])), id]);
}

// =============================================================================
// SKRINING
// =============================================================================
export const SELECT_SKRINING = `
  SELECT s.*, n.nama AS petugas_nama, u.nama AS dicatat_nama, k.no_registrasi
    FROM tk_skrining s
    LEFT JOIN nakes n ON n.id = s.petugas_id
    LEFT JOIN pengguna u ON u.id = s.dicatat_oleh
    LEFT JOIN kunjungan k ON k.id = s.kunjungan_id`;

const jsonKolom = (v) => (v === null || v === undefined ? null : typeof v === 'string' ? JSON.parse(v) : v);

export function bentukSkrining(r) {
  if (!r) return r;
  return { ...r, tanggal: tgl(r.tanggal), jawaban: jsonKolom(r.jawaban), rincian: jsonKolom(r.rincian), hasil_label: HASIL[r.hasil]?.label ?? r.hasil, hasil_tone: HASIL[r.hasil]?.tone ?? 'neutral' };
}

export async function getSkrining(id) {
  const r = await queryOne(`${SELECT_SKRINING} WHERE s.id = ? AND s.deleted_at IS NULL`, [id]);
  if (!r) throw NotFound('Data skrining');
  return bentukSkrining(r);
}

export async function daftarSkrining(pasienId) {
  return (await query(`${SELECT_SKRINING} WHERE s.pasien_id = ? AND s.deleted_at IS NULL ORDER BY s.tanggal DESC, s.id DESC`, [pasienId])).map(bentukSkrining);
}

/** Butir instrumen aktif (urut nomor). */
export async function itemInstrumen(jenis, kelompok) {
  const where = ['aktif = 1'];
  const params = [];
  if (jenis) {
    where.push('jenis = ?');
    params.push(jenis);
  }
  if (kelompok) {
    where.push('kelompok = ?');
    params.push(kelompok);
  }
  return query(`SELECT id, jenis, kelompok, nomor, kode, teks, domain, sumber, sampel, aktif FROM tk_instrumen_item WHERE ${where.join(' AND ')} ORDER BY jenis, CAST(kelompok AS UNSIGNED), kelompok, nomor`, params);
}

/**
 * Validasi umur/kelompok, hitung skor & hasil skrining. Mutasi `d` (umur_bulan, kelompok, skor, hasil, rincian, rujuk).
 * @param {{ id?: number }} [opsi]  id = baris yang sedang diubah (dikecualikan dari cek KPSP ulang)
 */
export async function lengkapiSkrining(d, p, { id = null } = {}) {
  const bulan = umurBulanPenuh(p.tanggal_lahir, d.tanggal);
  if (bulan === null) throw ValidationError({ tanggal: 'Tanggal skrining sebelum tanggal lahir pasien' });
  const bulanKpsp = umurBulanKpsp(p.tanggal_lahir, d.tanggal);
  const umur = d.jenis === 'KPSP' ? bulanKpsp : bulan;
  const salahUmur = cekUmur(d.jenis, umur);
  if (salahUmur) throw ValidationError({ jenis: salahUmur });
  const otomatis = kelompokInstrumen(d.jenis, bulan, bulanKpsp);
  let kelompok = otomatis;
  if (d.kelompok && d.kelompok !== otomatis) {
    // Pilihan manual hanya untuk KPSP: umur skrining yang lebih muda (anak datang dengan keluhan, Permenkes 66/2014).
    const n = Number(d.kelompok);
    if (d.jenis !== 'KPSP' || !JADWAL_KPSP.includes(n) || n > bulanKpsp) {
      throw ValidationError({ kelompok: d.jenis === 'KPSP' ? `Kelompok KPSP harus umur jadwal ≤ ${bulanKpsp} bulan` : `Kelompok ${d.jenis} untuk umur ini: ${otomatis}` });
    }
    kelompok = String(n);
  }
  const items = d.jenis === 'TDL' ? [] : await itemInstrumen(d.jenis, kelompok);
  let ulangMeragukan = false;
  if (d.jenis === 'KPSP') {
    const prev = await queryOne(
      `SELECT id FROM tk_skrining WHERE pasien_id = ? AND jenis = 'KPSP' AND kelompok = ? AND hasil = 'MERAGUKAN' AND deleted_at IS NULL
          AND tanggal < ? AND tanggal >= DATE_SUB(?, INTERVAL 30 DAY) AND id <> ? ORDER BY tanggal DESC LIMIT 1`,
      [p.id, kelompok, d.tanggal, d.tanggal, id ?? 0],
    );
    ulangMeragukan = Boolean(prev);
  }
  const n = nilaiSkrining(d.jenis, { jawaban: d.jawaban, items, ulangMeragukan });
  if (n.galat) throw ValidationError(n.galat);
  d.umur_bulan = umur;
  d.kelompok = kelompok;
  d.skor = n.skor;
  d.hasil = n.hasil;
  d.rincian = n.rincian;
  d.rujuk = n.rujuk ? 1 : 0;
  if (!d.tindak_lanjut) d.tindak_lanjut = n.saran || null;
  return { ...n, items_dipakai: items.length, kelompok_label: d.jenis === 'TDD' ? KELOMPOK_TDD.find((k) => k.kode === kelompok)?.label : d.jenis === 'KPSP' ? `KPSP umur ${kelompok} bulan` : null };
}

const KOLOM_SKRINING = ['pasien_id', 'kunjungan_id', 'tanggal', 'jenis', 'umur_bulan', 'kelompok', 'jawaban', 'skor', 'hasil', 'rincian', 'rujuk', 'tindak_lanjut', 'catatan', 'petugas_id'];
const nilaiSkr = (c, v) => (c === 'jawaban' || c === 'rincian' ? (v === null || v === undefined ? null : JSON.stringify(v)) : nilaiDb(v));

export async function simpanSkriningBaru(d, userId) {
  const cols = KOLOM_SKRINING.filter((c) => d[c] !== undefined);
  const r = await query(`INSERT INTO tk_skrining (${cols.join(', ')}, dicatat_oleh) VALUES (${cols.map(() => '?').join(', ')}, ?)`, [...cols.map((c) => nilaiSkr(c, d[c])), userId]);
  return r.insertId;
}

export async function ubahSkrining(id, d) {
  const cols = KOLOM_SKRINING.filter((c) => c !== 'pasien_id' && c !== 'jenis');
  await query(`UPDATE tk_skrining SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND deleted_at IS NULL`, [...cols.map((c) => nilaiSkr(c, d[c])), id]);
}

// =============================================================================
// REGISTER risiko stunting / wasting / underweight / gizi buruk / gizi lebih
// =============================================================================
export const KATEGORI_REGISTER = {
  BERISIKO: { label: 'Berisiko (stunting / wasting / underweight / gizi buruk)', sql: '(t.stunting = 1 OR t.wasting = 1 OR t.underweight = 1 OR t.gizi_buruk = 1)' },
  STUNTING: { label: 'Stunting (TB/U < −2 SD)', sql: 't.stunting = 1' },
  WASTING: { label: 'Wasting/kurus (BB/PB-TB atau IMT/U 5–18 th < −2 SD)', sql: 't.wasting = 1' },
  UNDERWEIGHT: { label: 'Underweight (BB/U < −2 SD, balita)', sql: 't.underweight = 1' },
  GIZI_BURUK: { label: 'Gizi buruk', sql: 't.gizi_buruk = 1' },
  GIZI_LEBIH: { label: 'Gizi lebih / obesitas', sql: 't.gizi_lebih = 1' },
  SEMUA: { label: 'Semua pengukuran', sql: '1 = 1' },
};

export function filterRegister(f) {
  const where = ['t.deleted_at IS NULL', 't.tanggal >= ?', 't.tanggal <= ?', KATEGORI_REGISTER[f.kategori ?? 'BERISIKO'].sql];
  const params = [f.dari, f.sampai];
  if (f.kelompok === 'BALITA') where.push("t.standar = 'WHO2006'");
  else if (f.kelompok === 'ANAK') where.push("t.standar = 'WHO2007'");
  if (f.q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR p.nama_ibu LIKE ?)');
    params.push(likeParam(f.q), likeParam(f.q), likeParam(f.q));
  }
  return { where: where.join(' AND '), params };
}

export const SELECT_REGISTER = `
  SELECT t.id, t.pasien_id, t.kunjungan_id, t.tanggal, t.umur_hari, t.jenis_kelamin, t.standar, t.bb_kg, t.pb_tb_cm, t.cara_ukur, t.pb_tb_koreksi_cm,
         t.lk_cm, t.lila_cm, t.edema, t.imt, t.z_bb_u, t.z_tb_u, t.z_bb_tb, t.z_imt_u, t.z_lk_u, t.z_lila_u,
         t.kat_bb_u, t.kat_tb_u, t.kat_bb_tb, t.kat_imt_u, t.kat_lk_u, t.flag_z, t.stunting, t.wasting, t.underweight, t.gizi_buruk, t.gizi_lebih,
         p.no_rm, p.nama AS pasien_nama, p.tanggal_lahir, p.nama_ibu, p.alamat, k.no_registrasi
    FROM tk_pengukuran t
    JOIN pasien p ON p.id = t.pasien_id
    LEFT JOIN kunjungan k ON k.id = t.kunjungan_id`;

/** Rekap anak unik pada periode (anak dihitung sekali per status bila PERNAH memenuhi kriteria). */
export async function rekapRegister(f) {
  const base = filterRegister({ ...f, kategori: 'SEMUA' });
  const r = await queryOne(
    `SELECT COUNT(DISTINCT t.pasien_id) AS anak_diukur, COUNT(*) AS pengukuran,
            COUNT(DISTINCT IF(t.stunting = 1, t.pasien_id, NULL)) AS stunting,
            COUNT(DISTINCT IF(t.wasting = 1, t.pasien_id, NULL)) AS wasting,
            COUNT(DISTINCT IF(t.underweight = 1, t.pasien_id, NULL)) AS underweight,
            COUNT(DISTINCT IF(t.gizi_buruk = 1, t.pasien_id, NULL)) AS gizi_buruk,
            COUNT(DISTINCT IF(t.gizi_lebih = 1, t.pasien_id, NULL)) AS gizi_lebih
       FROM tk_pengukuran t JOIN pasien p ON p.id = t.pasien_id WHERE ${base.where}`,
    base.params,
  );
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)]));
}

/** Baris CSV register. */
export function barisCsvRegister(r) {
  const kel = r.standar === 'WHO2007' ? 'ANAK' : 'BALITA';
  const z = (v) => (v === null || v === undefined ? '' : Number(v));
  return [
    tgl(r.tanggal), r.no_rm, r.pasien_nama, r.jenis_kelamin, tgl(r.tanggal_lahir), Math.floor(Number(r.umur_hari) / HARI_PER_BULAN), r.standar ?? '',
    z(r.bb_kg), z(r.pb_tb_cm), r.cara_ukur ?? '', z(r.lk_cm), z(r.lila_cm), Number(r.edema) ? 'Ya' : 'Tidak',
    z(r.z_bb_u), labelKategori('bb_u', kel, r.kat_bb_u) ?? '', z(r.z_tb_u), labelKategori('tb_u', kel, r.kat_tb_u) ?? '',
    z(r.z_bb_tb), labelKategori('bb_tb', kel, r.kat_bb_tb) ?? '', z(r.z_imt_u), labelKategori('imt_u', kel, r.kat_imt_u) ?? '',
    Number(r.stunting) ? 'Ya' : '', Number(r.wasting) ? 'Ya' : '', Number(r.underweight) ? 'Ya' : '', Number(r.gizi_buruk) ? 'Ya' : '', Number(r.gizi_lebih) ? 'Ya' : '',
    r.flag_z ?? '', r.nama_ibu ?? '', r.alamat ?? '', r.no_registrasi ?? '',
  ];
}

export const KEPALA_CSV_REGISTER = [
  'Tanggal ukur', 'No. RM', 'Nama anak', 'JK', 'Tanggal lahir', 'Umur (bulan)', 'Standar', 'BB (kg)', 'PB/TB (cm)', 'Cara ukur', 'LK (cm)', 'LiLA (cm)', 'Edema',
  'Z BB/U', 'Kategori BB/U', 'Z PB-TB/U', 'Kategori PB-TB/U', 'Z BB/PB-TB', 'Kategori BB/PB-TB', 'Z IMT/U', 'Kategori IMT/U',
  'Stunting', 'Wasting', 'Underweight', 'Gizi buruk', 'Gizi lebih', 'Z di luar rentang WHO', 'Nama ibu', 'Alamat', 'No. registrasi',
];
