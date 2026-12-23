/**
 * JADWAL IMUNISASI, DAFTAR JATUH TEMPO, RIWAYAT LUAR RS, KIPI TERSTRUKTUR & PENGINGAT (migrasi 807).
 * Perhitungan jadwal = jadwal.engine.js (murni); modul ini hanya memuat data & menyimpan.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { likeParam } from '../../core/http.js';
import { formatDate } from '../../utils/date.js';
import { picuUntukPasien } from '../notifikasi/notifikasi.service.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { hitungJadwal, pilihPengingat, keHari, dariHari, PENGATURAN_BAWAAN } from './jadwal.engine.js';
import { GEJALA_KIPI, KRITERIA_SERIUS, GEJALA_WASPADA, cekKlasifikasiKipi, ringkasKipi } from './kipi.rules.js';

const b01 = (v) => (v ? 1 : 0);

// ---------------------------------------------------------------------------
// Pengaturan & definisi jadwal
// ---------------------------------------------------------------------------
export async function pengaturan() {
  const r = await queryOne('SELECT * FROM imunisasi_jadwal_pengaturan WHERE id = 1');
  return {
    je_endemis: Boolean(r?.je_endemis ?? PENGATURAN_BAWAAN.je_endemis),
    sertakan_bias: Boolean(r?.sertakan_bias ?? PENGATURAN_BAWAAN.sertakan_bias),
    sertakan_idai: Boolean(r?.sertakan_idai ?? PENGATURAN_BAWAAN.sertakan_idai),
    pengingat_aktif: Boolean(r?.pengingat_aktif ?? 1),
    pengingat_hari_sebelum: Number(r?.pengingat_hari_sebelum ?? 3),
    pengingat_terlambat: Boolean(r?.pengingat_terlambat ?? 1),
    usia_maks_bulan: Number(r?.usia_maks_bulan ?? 60),
    pengingat_terakhir: r?.pengingat_terakhir ?? null,
  };
}

export async function simpanPengaturan(b, user) {
  await query('INSERT IGNORE INTO imunisasi_jadwal_pengaturan (id) VALUES (1)');
  const kolom = ['je_endemis', 'sertakan_bias', 'sertakan_idai', 'pengingat_aktif', 'pengingat_terlambat'];
  const set = [];
  const params = [];
  for (const k of kolom) if (b[k] !== undefined) (set.push(`${k} = ?`), params.push(b01(b[k])));
  for (const k of ['pengingat_hari_sebelum', 'usia_maks_bulan']) if (b[k] !== undefined) (set.push(`${k} = ?`), params.push(b[k]));
  if (set.length) await query(`UPDATE imunisasi_jadwal_pengaturan SET ${set.join(', ')}, updated_by = ? WHERE id = 1`, [...params, user?.id ?? null]);
  return pengaturan();
}

export function definisi() {
  return query(
    `SELECT j.*, v.id AS vaksin_id, v.nama AS vaksin_nama, v.program, v.aktif AS vaksin_aktif
       FROM imunisasi_jadwal j LEFT JOIN imunisasi_vaksin v ON v.kode = j.vaksin_kode
      ORDER BY j.urutan, j.vaksin_kode, j.dosis_ke`,
  );
}

const KOLOM_DEFINISI = ['label', 'usia_rek_bulan', 'usia_rek_hari', 'usia_min_hari', 'usia_maks_hari', 'interval_min_hari', 'jendela_hari', 'aktif', 'catatan'];
export async function ubahDefinisi(id, b, user) {
  const cur = await queryOne('SELECT * FROM imunisasi_jadwal WHERE id = ?', [id]);
  if (!cur) throw NotFound('Definisi jadwal');
  const set = [];
  const params = [];
  for (const k of KOLOM_DEFINISI) {
    if (b[k] === undefined) continue;
    set.push(`${k} = ?`);
    params.push(k === 'aktif' ? b01(b[k]) : b[k]);
  }
  if (set.length) await query(`UPDATE imunisasi_jadwal SET ${set.join(', ')}, updated_by = ? WHERE id = ?`, [...params, user?.id ?? null, id]);
  return queryOne('SELECT * FROM imunisasi_jadwal WHERE id = ?', [id]);
}

/** Definisi aktif untuk mesin (kolom angka dinormalkan). */
async function jadwalAktif() {
  const rows = await query('SELECT * FROM imunisasi_jadwal WHERE aktif = 1');
  return rows.map((r) => ({
    ...r,
    dosis_ke: Number(r.dosis_ke),
    usia_rek_bulan: Number(r.usia_rek_bulan),
    usia_rek_hari: Number(r.usia_rek_hari),
    usia_min_hari: Number(r.usia_min_hari),
    usia_maks_hari: r.usia_maks_hari == null ? null : Number(r.usia_maks_hari),
    interval_min_hari: r.interval_min_hari == null ? null : Number(r.interval_min_hari),
    jendela_hari: Number(r.jendela_hari),
  }));
}

// ---------------------------------------------------------------------------
// Dosis tercatat (RS + riwayat luar RS)
// ---------------------------------------------------------------------------
/** Map pasien_id → dosis [{ id, sumber, vaksin_kode, dosis_ke, tanggal }]. */
export async function dosisPasien(pasienIds) {
  const ids = [...new Set(pasienIds.map(Number))].filter(Boolean);
  const map = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return map;
  const [rs, luar] = await Promise.all([
    query(
      `SELECT i.id, i.pasien_id, v.kode AS vaksin_kode, i.dosis_ke, DATE(i.waktu) AS tanggal
         FROM imunisasi i JOIN imunisasi_vaksin v ON v.id = i.vaksin_id
        WHERE i.pasien_id IN (?) AND i.batal_at IS NULL`,
      [ids],
    ),
    query(
      `SELECT l.id, l.pasien_id, v.kode AS vaksin_kode, l.dosis_ke, l.tanggal
         FROM imunisasi_riwayat_luar l JOIN imunisasi_vaksin v ON v.id = l.vaksin_id
        WHERE l.pasien_id IN (?) AND l.deleted_at IS NULL`,
      [ids],
    ),
  ]);
  for (const r of rs) map.get(Number(r.pasien_id))?.push({ id: r.id, sumber: 'RS', vaksin_kode: r.vaksin_kode, dosis_ke: Number(r.dosis_ke), tanggal: String(r.tanggal).slice(0, 10) });
  for (const r of luar) map.get(Number(r.pasien_id))?.push({ id: r.id, sumber: 'LUAR', vaksin_kode: r.vaksin_kode, dosis_ke: Number(r.dosis_ke), tanggal: String(r.tanggal).slice(0, 10) });
  // HB0 yang dicatat di perawatan esensial bayi baru lahir (panel BBL, kia_bbl_esensial) dihitung sebagai dosis
  // bila belum ada di tabel imunisasi/riwayat luar — agar jadwal tidak lagi menyarankan "HB0 berikan sekarang".
  const bbl = await query(
    "SELECT id, pasien_id, DATE(hb0_waktu) AS tanggal FROM kia_bbl_esensial WHERE pasien_id IN (?) AND hb0_status = 'YA' AND hb0_waktu IS NOT NULL",
    [ids],
  ).catch(() => []);
  for (const r of bbl) {
    const daftar = map.get(Number(r.pasien_id));
    if (daftar && !daftar.some((d) => d.vaksin_kode === 'HB0')) daftar.push({ id: r.id, sumber: 'BBL', vaksin_kode: 'HB0', dosis_ke: 1, tanggal: String(r.tanggal).slice(0, 10) });
  }
  return map;
}

const PASIEN_COLS = 'p.id, p.no_rm, p.nama, p.tanggal_lahir, p.jenis_kelamin, p.nama_ibu, p.is_meninggal';

/**
 * Status jadwal imunisasi seorang pasien + riwayat (RS & luar) + KIPI.
 * @param {{ hariIni?:string, override?:{ sertakan_idai?:boolean, je_endemis?:boolean, sertakan_bias?:boolean } }} [opt]
 */
export async function statusPasien(pasienId, { hariIni = formatDate(), override = {} } = {}) {
  const p = await queryOne(`SELECT ${PASIEN_COLS} FROM pasien p WHERE p.id = ? AND p.deleted_at IS NULL`, [pasienId]);
  if (!p) throw NotFound('Pasien');
  const [set, jadwal, dosisMap, luar, kipi] = await Promise.all([pengaturan(), jadwalAktif(), dosisPasien([pasienId]), riwayatLuar(pasienId), kipiPasien(pasienId)]);
  const pengaturanEfektif = {
    je_endemis: override.je_endemis ?? set.je_endemis,
    sertakan_bias: override.sertakan_bias ?? set.sertakan_bias,
    sertakan_idai: override.sertakan_idai ?? set.sertakan_idai,
  };
  const pasien = { id: p.id, no_rm: p.no_rm, nama: p.nama, tanggal_lahir: p.tanggal_lahir, jenis_kelamin: p.jenis_kelamin, nama_ibu: p.nama_ibu };
  if (!p.tanggal_lahir) return { pasien, tersedia: false, alasan: 'Tanggal lahir pasien belum diisi', riwayat_luar: luar, kipi };
  const hasil = hitungJadwal({ tanggalLahir: p.tanggal_lahir, jenisKelamin: p.jenis_kelamin, dosis: dosisMap.get(Number(pasienId)) ?? [], jadwal, pengaturan: pengaturanEfektif, hariIni });
  return { pasien, tersedia: true, ...hasil, riwayat_luar: luar, kipi };
}

// ---------------------------------------------------------------------------
// Daftar kerja jatuh tempo / terlambat (poli anak / imunisasi)
// ---------------------------------------------------------------------------
const STATUS_WORKLIST = ['JATUH_TEMPO', 'TERLAMBAT', 'AKAN_DATANG'];

/** Kandidat anak: lahir dalam `usiaMaksBulan` terakhir, pernah berkunjung (24 bln terakhir; opsional di unit tsb) atau pernah diimunisasi di RS. */
async function kandidatAnak({ hariIni, usiaMaksBulan, unitId = null, q = null, bolehRahasia = false, batas = 2000 }) {
  const where = ['p.deleted_at IS NULL', 'COALESCE(p.is_meninggal, 0) = 0', 'p.tanggal_lahir IS NOT NULL', 'p.tanggal_lahir <= ?', 'p.tanggal_lahir > DATE_SUB(?, INTERVAL ? MONTH)'];
  const params = [hariIni, hariIni, usiaMaksBulan];
  if (!bolehRahasia) where.push('COALESCE(p.is_rahasia, 0) = 0');
  const kj = ["k.pasien_id = p.id", "k.status <> 'BATAL'", 'k.waktu_daftar >= DATE_SUB(?, INTERVAL 24 MONTH)'];
  const kjParams = [hariIni];
  if (unitId) (kj.push('k.unit_id = ?'), kjParams.push(unitId));
  const ada = `EXISTS (SELECT 1 FROM kunjungan k WHERE ${kj.join(' AND ')})`;
  where.push(unitId ? ada : `(${ada} OR EXISTS (SELECT 1 FROM imunisasi i WHERE i.pasien_id = p.id AND i.batal_at IS NULL))`);
  params.push(...kjParams);
  if (q) {
    const like = likeParam(q);
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ?)');
    params.push(like, like);
  }
  return query(
    `SELECT ${PASIEN_COLS}, p.no_hp,
            (SELECT MAX(k2.waktu_daftar) FROM kunjungan k2 WHERE k2.pasien_id = p.id) AS kunjungan_terakhir
       FROM pasien p WHERE ${where.join(' AND ')}
      ORDER BY p.tanggal_lahir DESC LIMIT ?`,
    [...params, batas],
  );
}

/**
 * @param {{ hariIni?:string, dari?:string, sampai?:string, status?:string[], unit_id?:number|null, usia_maks_bulan?:number, q?:string, bolehRahasia?:boolean }} f
 */
export async function worklist(f = {}) {
  const hariIni = f.hariIni ?? formatDate();
  const dari = f.dari ?? hariIni;
  const sampai = f.sampai ?? dariHari(keHari(hariIni) + 7);
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  const status = (f.status?.length ? f.status : STATUS_WORKLIST).filter((s) => STATUS_WORKLIST.includes(s));
  const set = await pengaturan();
  const usiaMaks = Math.min(Math.max(Number(f.usia_maks_bulan ?? set.usia_maks_bulan) || 60, 1), 216);
  const [anak, jadwal] = await Promise.all([kandidatAnak({ hariIni, usiaMaksBulan: usiaMaks, unitId: f.unit_id ?? null, q: f.q ?? null, bolehRahasia: f.bolehRahasia }), jadwalAktif()]);
  const dosisMap = await dosisPasien(anak.map((a) => a.id));
  const rows = [];
  for (const a of anak) {
    const h = hitungJadwal({ tanggalLahir: a.tanggal_lahir, jenisKelamin: a.jenis_kelamin, dosis: dosisMap.get(Number(a.id)) ?? [], jadwal, pengaturan: set, hariIni });
    const dosis = h.items.filter((it) => {
      if (!status.includes(it.status)) return false;
      if (it.status === 'AKAN_DATANG') return !it.menunggu_dosis_sebelumnya && it.tgl_jatuh_tempo >= dari && it.tgl_jatuh_tempo <= sampai;
      return it.dapat_diberi_sekarang;
    });
    if (!dosis.length) continue;
    rows.push({
      pasien_id: a.id,
      no_rm: a.no_rm,
      nama: a.nama,
      tanggal_lahir: a.tanggal_lahir,
      jenis_kelamin: a.jenis_kelamin,
      nama_ibu: a.nama_ibu,
      no_hp: a.no_hp,
      usia_bulan: h.usia_bulan,
      kunjungan_terakhir: a.kunjungan_terakhir,
      idl: h.idl.status,
      terlambat: dosis.filter((d) => d.status === 'TERLAMBAT').length,
      jatuh_tempo: dosis.reduce((m, d) => (d.tgl_jatuh_tempo < m ? d.tgl_jatuh_tempo : m), '9999-12-31'),
      dosis: dosis.map((d) => ({ kode: d.kode, label: d.label, status: d.status, kategori: d.kategori, tgl_jatuh_tempo: d.tgl_jatuh_tempo, tgl_batas: d.tgl_batas, perlu_ulang: Boolean(d.perlu_ulang) })),
    });
  }
  rows.sort((x, y) => y.terlambat - x.terlambat || (x.jatuh_tempo < y.jatuh_tempo ? -1 : x.jatuh_tempo > y.jatuh_tempo ? 1 : 0));
  return { hari_ini: hariIni, dari, sampai, status, usia_maks_bulan: usiaMaks, diperiksa: anak.length, rows };
}

// ---------------------------------------------------------------------------
// Riwayat imunisasi luar RS
// ---------------------------------------------------------------------------
export function riwayatLuar(pasienId) {
  return query(
    `SELECT l.*, v.kode AS vaksin_kode, v.nama AS vaksin_nama FROM imunisasi_riwayat_luar l JOIN imunisasi_vaksin v ON v.id = l.vaksin_id
      WHERE l.pasien_id = ? AND l.deleted_at IS NULL ORDER BY l.tanggal, v.urutan, l.dosis_ke`,
    [pasienId],
  );
}

export async function tambahRiwayatLuar(b, user) {
  return transaction(async (conn) => {
    const p = await queryOne('SELECT id, tanggal_lahir FROM pasien WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [b.pasien_id], conn);
    if (!p) throw NotFound('Pasien');
    if (p.tanggal_lahir && b.tanggal < String(p.tanggal_lahir).slice(0, 10)) throw BadRequest('Tanggal imunisasi sebelum tanggal lahir pasien');
    const v = await queryOne('SELECT id, nama, dosis_maks FROM imunisasi_vaksin WHERE id = ?', [b.vaksin_id], conn);
    if (!v) throw BadRequest('Vaksin tidak ditemukan');
    if (b.dosis_ke > Number(v.dosis_maks)) throw BadRequest(`Dosis ke-${b.dosis_ke} di luar seri ${v.nama} (${v.dosis_maks} dosis)`);
    const dupRs = await queryOne('SELECT id FROM imunisasi WHERE pasien_id = ? AND vaksin_id = ? AND dosis_ke = ? AND batal_at IS NULL', [b.pasien_id, b.vaksin_id, b.dosis_ke], conn);
    if (dupRs) throw Conflict(`${v.nama} dosis ke-${b.dosis_ke} sudah tercatat sebagai pemberian di RS`);
    const dup = await queryOne('SELECT id FROM imunisasi_riwayat_luar WHERE pasien_id = ? AND vaksin_id = ? AND dosis_ke = ? AND deleted_at IS NULL', [b.pasien_id, b.vaksin_id, b.dosis_ke], conn);
    if (dup) throw Conflict(`${v.nama} dosis ke-${b.dosis_ke} sudah tercatat di riwayat luar RS`);
    const r = await query(
      'INSERT INTO imunisasi_riwayat_luar (pasien_id, vaksin_id, dosis_ke, tanggal, tempat, sumber, no_batch, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [b.pasien_id, b.vaksin_id, b.dosis_ke, b.tanggal, b.tempat ?? null, b.sumber ?? 'BUKU_KIA', b.no_batch ?? null, b.catatan ?? null, user?.id ?? null],
      conn,
    );
    return queryOne('SELECT l.*, v.kode AS vaksin_kode, v.nama AS vaksin_nama FROM imunisasi_riwayat_luar l JOIN imunisasi_vaksin v ON v.id = l.vaksin_id WHERE l.id = ?', [r.insertId], conn);
  });
}

export async function getRiwayatLuar(id) {
  const r = await queryOne('SELECT * FROM imunisasi_riwayat_luar WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r) throw NotFound('Riwayat imunisasi luar RS');
  return r;
}

export async function hapusRiwayatLuar(id, user) {
  await getRiwayatLuar(id);
  await query('UPDATE imunisasi_riwayat_luar SET deleted_at = NOW(), deleted_by = ? WHERE id = ? AND deleted_at IS NULL', [user?.id ?? null, id]);
}

// ---------------------------------------------------------------------------
// KIPI terstruktur
// ---------------------------------------------------------------------------
export { GEJALA_KIPI, KRITERIA_SERIUS, GEJALA_WASPADA, cekKlasifikasiKipi, ringkasKipi };

const KIPI_COLS = `q.*, i.dosis_ke, i.waktu AS waktu_imunisasi, i.no_batch, v.kode AS vaksin_kode, v.nama AS vaksin_nama,
  p.no_rm, p.nama AS pasien_nama, p.tanggal_lahir, ${NAMA_NAKES_SQL('n')} AS nakes_nama, u.nama AS dibuat_oleh_nama`;
const KIPI_FROM = `imunisasi_kipi q
  JOIN imunisasi i ON i.id = q.imunisasi_id
  JOIN imunisasi_vaksin v ON v.id = i.vaksin_id
  JOIN pasien p ON p.id = q.pasien_id
  LEFT JOIN nakes n ON n.id = q.nakes_id
  LEFT JOIN pengguna u ON u.id = q.created_by`;

const parseJson = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? JSON.parse(v || '[]') : (v ?? []));
const normKipi = (r) => (r ? { ...r, gejala: parseJson(r.gejala), kriteria_serius: parseJson(r.kriteria_serius) } : r);

export async function getKipi(id) {
  const r = await queryOne(`SELECT ${KIPI_COLS} FROM ${KIPI_FROM} WHERE q.id = ?`, [id]);
  if (!r) throw NotFound('Laporan KIPI');
  return normKipi(r);
}
export async function kipiImunisasi(imunisasiId) {
  return (await query(`SELECT ${KIPI_COLS} FROM ${KIPI_FROM} WHERE q.imunisasi_id = ? AND q.batal_at IS NULL ORDER BY q.onset`, [imunisasiId])).map(normKipi);
}
export async function kipiPasien(pasienId) {
  return (await query(`SELECT ${KIPI_COLS} FROM ${KIPI_FROM} WHERE q.pasien_id = ? AND q.batal_at IS NULL ORDER BY q.onset DESC`, [pasienId])).map(normKipi);
}
export async function daftarKipi({ dari, sampai, klasifikasi, belum_dilaporkan }) {
  const where = ['q.batal_at IS NULL', 'q.onset BETWEEN ? AND ?'];
  const params = [`${dari} 00:00:00`, `${sampai} 23:59:59`];
  if (klasifikasi) (where.push('q.klasifikasi = ?'), params.push(klasifikasi));
  if (belum_dilaporkan) where.push('q.dilaporkan_at IS NULL');
  return (await query(`SELECT ${KIPI_COLS} FROM ${KIPI_FROM} WHERE ${where.join(' AND ')} ORDER BY q.onset DESC LIMIT 500`, params)).map(normKipi);
}

export async function tambahKipi(imunisasiId, b, user) {
  const id = await transaction(async (conn) => {
    const i = await queryOne('SELECT id, pasien_id, waktu, batal_at, kipi FROM imunisasi WHERE id = ? FOR UPDATE', [imunisasiId], conn);
    if (!i) throw NotFound('Data imunisasi');
    if (i.batal_at) throw Conflict('Pencatatan imunisasi ini sudah dibatalkan');
    if (String(b.onset).slice(0, 16) < String(i.waktu).slice(0, 16)) throw BadRequest('Onset KIPI tidak boleh sebelum waktu imunisasi');
    const salah = cekKlasifikasiKipi(b);
    if (salah) throw BadRequest(salah);
    if (b.dilaporkan_at && !b.dilaporkan_ke) throw BadRequest('Pilih tujuan pelaporan KIPI');
    const r = await query(
      `INSERT INTO imunisasi_kipi (imunisasi_id, pasien_id, onset, gejala, gejala_lain, suhu, klasifikasi, kriteria_serius, tindakan, outcome,
         dilaporkan_ke, dilaporkan_at, no_laporan, nakes_id, catatan, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        i.id, i.pasien_id, b.onset, JSON.stringify(b.gejala), b.gejala_lain ?? null, b.suhu ?? null, b.klasifikasi, JSON.stringify(b.kriteria_serius ?? []),
        b.tindakan ?? null, b.outcome ?? 'BELUM_SEMBUH', b.dilaporkan_ke ?? null, b.dilaporkan_at ?? null, b.no_laporan ?? null, b.nakes_id ?? user?.nakesId ?? null,
        b.catatan ?? null, user?.id ?? null, user?.id ?? null,
      ],
      conn,
    );
    if (!i.kipi) await query('UPDATE imunisasi SET kipi = ? WHERE id = ?', [ringkasKipi(b), i.id], conn);
    return r.insertId;
  });
  return getKipi(id);
}

const KOLOM_KIPI = ['onset', 'gejala', 'gejala_lain', 'suhu', 'klasifikasi', 'kriteria_serius', 'tindakan', 'outcome', 'dilaporkan_ke', 'dilaporkan_at', 'no_laporan', 'nakes_id', 'catatan'];
export async function ubahKipi(id, b, user) {
  const cur = await getKipi(id);
  if (cur.batal_at) throw Conflict('Laporan KIPI sudah dibatalkan');
  const gabung = { ...cur, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
  const salah = cekKlasifikasiKipi(gabung);
  if (salah) throw BadRequest(salah);
  if (gabung.dilaporkan_at && !gabung.dilaporkan_ke) throw BadRequest('Pilih tujuan pelaporan KIPI');
  if (gabung.onset && String(gabung.onset).slice(0, 16) < String(cur.waktu_imunisasi).slice(0, 16)) throw BadRequest('Onset KIPI tidak boleh sebelum waktu imunisasi');
  const set = [];
  const params = [];
  for (const k of KOLOM_KIPI) {
    if (b[k] === undefined) continue;
    set.push(`${k} = ?`);
    params.push(k === 'gejala' || k === 'kriteria_serius' ? JSON.stringify(b[k] ?? []) : b[k]);
  }
  if (b.batal) set.push('batal_at = NOW()');
  if (set.length) await query(`UPDATE imunisasi_kipi SET ${set.join(', ')}, updated_by = ? WHERE id = ?`, [...params, user?.id ?? null, id]);
  return getKipi(id);
}

// ---------------------------------------------------------------------------
// Kartu / sertifikat imunisasi
// ---------------------------------------------------------------------------
export async function kartu(pasienId, { hariIni = formatDate() } = {}) {
  const st = await statusPasien(pasienId, { hariIni });
  const [rs, profil] = await Promise.all([
    query(
      `SELECT i.id, i.dosis_ke, i.waktu, i.no_batch, i.kedaluwarsa, i.lokasi_suntik, i.rute, v.kode AS vaksin_kode, v.nama AS vaksin_nama, v.urutan,
              ${NAMA_NAKES_SQL('n')} AS nakes_nama, i.status_lapor, i.ihs_immunization
         FROM imunisasi i JOIN imunisasi_vaksin v ON v.id = i.vaksin_id LEFT JOIN nakes n ON n.id = i.nakes_id
        WHERE i.pasien_id = ? AND i.batal_at IS NULL ORDER BY i.waktu`,
      [pasienId],
    ),
    queryOne("SELECT JSON_UNQUOTE(JSON_EXTRACT(nilai, '$.nama')) AS nama FROM pengaturan WHERE kunci = 'rumah_sakit'"),
  ]);
  const tidakSah = new Set((st.dosis_tidak_sah ?? []).map((d) => `${d.sumber}#${d.id}`));
  const dosis = [
    ...rs.map((r) => ({
      sumber: 'RS',
      id: r.id,
      tanggal: String(r.waktu).slice(0, 10),
      vaksin_kode: r.vaksin_kode,
      vaksin_nama: r.vaksin_nama,
      dosis_ke: r.dosis_ke,
      no_batch: r.no_batch,
      tempat: profil?.nama ?? 'Rumah Sakit',
      petugas: r.nakes_nama ?? null,
      terlapor_satusehat: r.status_lapor === 'TERKIRIM',
      sah: !tidakSah.has(`RS#${r.id}`),
    })),
    ...st.riwayat_luar.map((l) => ({
      sumber: 'LUAR',
      id: l.id,
      tanggal: String(l.tanggal).slice(0, 10),
      vaksin_kode: l.vaksin_kode,
      vaksin_nama: l.vaksin_nama,
      dosis_ke: l.dosis_ke,
      no_batch: l.no_batch ?? null,
      tempat: l.tempat ?? null,
      petugas: null,
      terlapor_satusehat: false,
      sah: !tidakSah.has(`LUAR#${l.id}`),
    })),
  ].sort((a, b) => (a.tanggal < b.tanggal ? -1 : a.tanggal > b.tanggal ? 1 : 0));
  return {
    rs: profil?.nama ?? null,
    pasien: st.pasien,
    tersedia: st.tersedia,
    dosis,
    idl: st.idl ?? null,
    baduta: st.baduta ?? null,
    berikutnya: (st.items ?? []).filter((it) => it.status !== 'SELESAI' && it.status !== 'LEWAT_USIA' && it.status !== 'TIDAK_TERCATAT').slice(0, 8).map((it) => ({ label: it.label, status: it.status, tgl_jatuh_tempo: it.tgl_jatuh_tempo })),
    dicetak: hariIni,
  };
}

// ---------------------------------------------------------------------------
// Pengingat jatuh tempo (WA/email lewat modul notifikasi; izin pasien ditegakkan antrikan())
// ---------------------------------------------------------------------------
const tglId = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-');
  return `${d}-${m}-${y}`;
};

/**
 * Antrikan pengingat untuk semua anak dalam cakupan. Idempoten: satu baris imunisasi_pengingat per
 * pasien × tanggal × jenis; baris yang sudah DIANTRIKAN tidak diproses ulang, yang TIDAK_TERKIRIM
 * (mis. belum ada izin notifikasi) dicoba lagi pada putaran berikutnya.
 * @param {{ hariIni?:string, pasienIds?:number[] }} [opt] pasienIds = batasi ke pasien tertentu (uji / manual)
 */
export async function prosesPengingat({ hariIni = formatDate(), pasienIds = null } = {}) {
  const set = await pengaturan();
  const jadwal = await jadwalAktif();
  const anak = pasienIds?.length
    ? await query(`SELECT ${PASIEN_COLS} FROM pasien p WHERE p.id IN (?) AND p.deleted_at IS NULL AND COALESCE(p.is_meninggal, 0) = 0 AND p.tanggal_lahir IS NOT NULL`, [pasienIds])
    : await kandidatAnak({ hariIni, usiaMaksBulan: set.usia_maks_bulan, bolehRahasia: true, batas: 5000 });
  const dosisMap = await dosisPasien(anak.map((a) => a.id));
  let diperiksa = 0;
  let diantrikan = 0;
  let tidakTerkirim = 0;
  for (const a of anak) {
    diperiksa += 1;
    const h = hitungJadwal({ tanggalLahir: a.tanggal_lahir, jenisKelamin: a.jenis_kelamin, dosis: dosisMap.get(Number(a.id)) ?? [], jadwal, pengaturan: set, hariIni });
    const daftar = pilihPengingat(h, { hariIni, hariSebelum: set.pengingat_hari_sebelum, terlambat: set.pengingat_terlambat });
    for (const g of daftar) {
      const vaksin = g.label.join(', ').slice(0, 255);
      await query('INSERT IGNORE INTO imunisasi_pengingat (pasien_id, tanggal, jenis, vaksin) VALUES (?, ?, ?, ?)', [a.id, g.tanggal, g.jenis, vaksin]);
      const row = await queryOne('SELECT id, status FROM imunisasi_pengingat WHERE pasien_id = ? AND tanggal = ? AND jenis = ?', [a.id, g.tanggal, g.jenis]);
      if (!row || row.status === 'DIANTRIKAN') continue;
      const hasil = await picuUntukPasien({
        pemicu: 'IMUNISASI_JATUH_TEMPO',
        pasienId: a.id,
        data: {
          vaksin,
          // TERLAMBAT: tanggal = batas tepat waktu yang sudah lewat → ajakan imunisasi kejar.
          keterangan: g.jenis === 'TERLAMBAT' ? 'sudah terlewat (imunisasi kejar) sejak' : 'jatuh tempo pada',
          tanggal: tglId(g.tanggal),
        },
        refTipe: 'imunisasi_pengingat',
        refId: row.id,
      });
      const ok = hasil.some((x) => x.id);
      if (ok) diantrikan += 1;
      else tidakTerkirim += 1;
      const ket = ok ? null : (hasil.map((x) => x.alasan).filter(Boolean).join('; ') || 'Template IMUNISASI_JATUH_TEMPO nonaktif / kontak kosong').slice(0, 255);
      await query('UPDATE imunisasi_pengingat SET status = ?, keterangan = ?, vaksin = ? WHERE id = ?', [ok ? 'DIANTRIKAN' : 'TIDAK_TERKIRIM', ket, vaksin, row.id]);
    }
  }
  return { hari_ini: hariIni, diperiksa, diantrikan, tidak_terkirim: tidakTerkirim };
}

/** Klaim putaran harian (atomik, lintas instans): true bila putaran hari ini belum berjalan. */
export async function klaimPengingatHarian(hariIni = formatDate()) {
  const r = await query(
    'UPDATE imunisasi_jadwal_pengaturan SET pengingat_terakhir = ? WHERE id = 1 AND pengingat_aktif = 1 AND (pengingat_terakhir IS NULL OR pengingat_terakhir < ?)',
    [hariIni, hariIni],
  );
  return r.affectedRows === 1;
}

export function daftarPengingat(pasienId) {
  return query('SELECT * FROM imunisasi_pengingat WHERE pasien_id = ? ORDER BY tanggal DESC LIMIT 50', [pasienId]);
}
