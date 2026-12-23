/**
 * Akses data bayi baru lahir (BBL) untuk modul /kia-neonatal — memuat konteks bayi (waktu lahir, berat
 * lahir, gestasi, HB0 dari tabel imunisasi), ringkasan kepatuhan, worklist lintas bayi, ekspor CSV,
 * dan data untuk builder SATUSEHAT (satusehat-bbl.js).
 */
import { query, queryOne } from '../../db/pool.js';
import { NotFound } from '../../core/errors.js';
import { formatDateTime } from '../../utils/date.js';
import { ringkasanBayi, waktuLahir, STATUS_PERLU_TINDAKAN } from './bbl.rules.js';

const parseJson = (v, def = []) => {
  if (v === null || v === undefined) return def;
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return def;
  }
};
export const bentukKn = (r) => (r ? { ...r, tanda_bahaya: parseJson(r.tanda_bahaya), kie: parseJson(r.kie) } : null);
export const bentukBallard = (r) => (r ? { ...r, nilai: parseJson(r.nilai, {}) } : null);

const SELECT_PASIEN = `SELECT p.id, p.no_rm, p.nama, p.jenis_kelamin, p.tanggal_lahir, p.jam_lahir, p.ibu_pasien_id, p.penjamin_id,
       p.is_meninggal, p.is_rahasia, ibu.nama AS ibu_nama, ibu.no_rm AS ibu_no_rm
  FROM pasien p LEFT JOIN pasien ibu ON ibu.id = p.ibu_pasien_id`;

/** Pasien bayi (404 bila tidak ada / terhapus / tanpa tanggal lahir). */
export async function muatBayi(pid, conn) {
  const b = await queryOne(`${SELECT_PASIEN} WHERE p.id = ? AND p.deleted_at IS NULL`, [pid], conn);
  if (!b) throw NotFound('Pasien bayi');
  return b;
}

export const SELECT_SKRINING = `SELECT s.*, TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS petugas_nama
  FROM kia_skrining_bbl s LEFT JOIN nakes n ON n.id = s.petugas_id`;
export const SELECT_KN = `SELECT kn.*, TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS petugas_nama, k.no_registrasi
  FROM kia_kunjungan_neonatal kn LEFT JOIN nakes n ON n.id = kn.petugas_id LEFT JOIN kunjungan k ON k.id = kn.kunjungan_id`;
export const SELECT_BALLARD = `SELECT b.*, TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS petugas_nama
  FROM kia_ballard b LEFT JOIN nakes n ON n.id = b.petugas_id`;
const SELECT_ESENSIAL = `SELECT e.*,
       TRIM(CONCAT_WS(' ', nv.gelar_depan, nv.nama, nv.gelar_belakang)) AS vitk_petugas_nama,
       TRIM(CONCAT_WS(' ', nm.gelar_depan, nm.nama, nm.gelar_belakang)) AS mata_petugas_nama
  FROM kia_bbl_esensial e LEFT JOIN nakes nv ON nv.id = e.vitk_petugas_id LEFT JOIN nakes nm ON nm.id = e.mata_petugas_id`;

/** Muat seluruh catatan BBL untuk sekumpulan pasien (batch — dipakai detail & worklist). */
async function muatCatatan(pids, conn) {
  if (!pids.length) return new Map();
  const [kelahiran, esensial, skrining, kn, ballard, hb0, neo, kunj] = await Promise.all([
    query('SELECT * FROM kia_kelahiran WHERE bayi_pasien_id IN (?) ORDER BY id', [pids], conn),
    query(`${SELECT_ESENSIAL} WHERE e.pasien_id IN (?)`, [pids], conn),
    query(`${SELECT_SKRINING} WHERE s.pasien_id IN (?) ORDER BY s.jenis, s.percobaan_ke, s.id`, [pids], conn),
    query(`${SELECT_KN} WHERE kn.pasien_id IN (?) ORDER BY kn.waktu, kn.id`, [pids], conn),
    query(`${SELECT_BALLARD} WHERE b.pasien_id IN (?) ORDER BY b.waktu DESC, b.id DESC`, [pids], conn),
    query(
      `SELECT i.id, i.pasien_id, i.waktu, i.no_batch, i.kunjungan_id, i.status_lapor
         FROM imunisasi i JOIN imunisasi_vaksin v ON v.id = i.vaksin_id
        WHERE i.pasien_id IN (?) AND v.kode = 'HB0' AND i.batal_at IS NULL ORDER BY i.waktu`,
      [pids],
      conn,
    ),
    query('SELECT pasien_id, berat_lahir_gram, usia_gestasi_minggu FROM kia_neonatal WHERE pasien_id IN (?) AND (berat_lahir_gram IS NOT NULL OR usia_gestasi_minggu IS NOT NULL) ORDER BY id', [pids], conn),
    // Kunjungan terakhir bayi: penjamin (BPJS?) & waktu pulang
    query(
      `SELECT k.id, k.pasien_id, k.jenis, k.status, k.unit_id, k.waktu_daftar, k.waktu_selesai, k.no_registrasi, pj.jenis AS penjamin_jenis, u.nama AS unit_nama
         FROM kunjungan k LEFT JOIN penjamin pj ON pj.id = k.penjamin_id LEFT JOIN unit u ON u.id = k.unit_id
        WHERE k.pasien_id IN (?) AND k.status <> 'BATAL' ORDER BY k.waktu_daftar DESC, k.id DESC`,
      [pids],
      conn,
    ),
  ]);
  const m = new Map(pids.map((id) => [Number(id), { kelahiran: null, esensial: null, skrining: [], kn: [], ballard: [], hb0: null, neo: [], kunjungan: [] }]));
  const ke = (id) => m.get(Number(id));
  for (const r of kelahiran) if (ke(r.bayi_pasien_id) && !ke(r.bayi_pasien_id).kelahiran) ke(r.bayi_pasien_id).kelahiran = r;
  for (const r of esensial) ke(r.pasien_id).esensial = r;
  for (const r of skrining) ke(r.pasien_id).skrining.push(r);
  for (const r of kn) ke(r.pasien_id).kn.push(bentukKn(r));
  for (const r of ballard) ke(r.pasien_id).ballard.push(bentukBallard(r));
  for (const r of hb0) if (!ke(r.pasien_id).hb0) ke(r.pasien_id).hb0 = r;
  for (const r of neo) ke(r.pasien_id).neo.push(r);
  for (const r of kunj) ke(r.pasien_id).kunjungan.push(r);
  return m;
}

/**
 * Data lahir efektif: kia_kelahiran (lahir di RS) → isian esensial (lahir di luar) → kia_neonatal (RL 3.7)
 * → Ballard terbaru (gestasi saja).
 */
export function infoLahir(bayi, c) {
  const dariPasien = waktuLahir(bayi.tanggal_lahir, bayi.jam_lahir);
  const lahir = c.kelahiran?.waktu_lahir ? { waktu: String(c.kelahiran.waktu_lahir).slice(0, 19), jamDiketahui: true } : dariPasien;
  const pertama = (arr, k) => arr.map((r) => r[k]).find((v) => v !== null && v !== undefined) ?? null;
  const beratLahir = c.kelahiran?.berat_lahir_gram ?? c.esensial?.berat_lahir_gram ?? pertama(c.neo, 'berat_lahir_gram');
  let gestasi = c.kelahiran?.usia_gestasi_minggu ?? c.esensial?.usia_gestasi_minggu ?? pertama(c.neo, 'usia_gestasi_minggu');
  let sumberGestasi = gestasi !== null ? 'CATATAN' : null;
  if (gestasi === null && c.ballard?.[0]) {
    gestasi = Math.floor(Number(c.ballard[0].usia_gestasi_minggu));
    sumberGestasi = 'BALLARD';
  }
  return {
    waktu_lahir: lahir.waktu,
    jam_diketahui: lahir.jamDiketahui,
    berat_lahir_gram: beratLahir === null ? null : Number(beratLahir),
    usia_gestasi_minggu: gestasi === null ? null : Number(gestasi),
    sumber_gestasi: sumberGestasi,
    lahir_di_rs: Boolean(c.kelahiran),
  };
}

function hitungRingkasan(bayi, c, sekarang) {
  const info = infoLahir(bayi, c);
  if (!info.waktu_lahir) return { info, ringkasan: null };
  const kAkhir = c.kunjungan[0] ?? null;
  const bpjs = kAkhir ? kAkhir.penjamin_jenis === 'BPJS' : false;
  const riSelesai = c.kunjungan.find((k) => k.jenis === 'RI' && k.status === 'SELESAI' && k.waktu_selesai);
  const adaAktif = c.kunjungan.some((k) => ['TERDAFTAR', 'MENUNGGU', 'TRIASE', 'DILAYANI'].includes(k.status));
  const ringkasan = ringkasanBayi({
    lahir: info.waktu_lahir,
    jamDiketahui: info.jam_diketahui,
    sekarang,
    beratLahir: info.berat_lahir_gram,
    gestasi: info.usia_gestasi_minggu,
    esensial: c.esensial,
    hb0: c.hb0,
    skrining: c.skrining,
    kn: c.kn,
    bpjs,
    pulangPada: !adaAktif && riSelesai ? riSelesai.waktu_selesai : null,
  });
  return { info, ringkasan };
}

/** Detail lengkap satu bayi + ringkasan. */
export async function detailBayi(pid, { sekarang = formatDateTime() } = {}) {
  const bayi = await muatBayi(pid);
  const c = (await muatCatatan([bayi.id])).get(Number(bayi.id));
  const { info, ringkasan } = hitungRingkasan(bayi, c, sekarang);
  const { is_rahasia: _r, ...pasien } = bayi;
  return {
    bayi: pasien,
    lahir: info,
    kelahiran: c.kelahiran,
    esensial: c.esensial,
    hb0: c.hb0,
    skrining: c.skrining,
    kn: c.kn,
    ballard: c.ballard,
    kunjungan_aktif: c.kunjungan.filter((k) => ['TERDAFTAR', 'MENUNGGU', 'TRIASE', 'DILAYANI'].includes(k.status)).map((k) => ({ id: k.id, no_registrasi: k.no_registrasi, jenis: k.jenis, unit_nama: k.unit_nama })),
    ringkasan,
  };
}

/**
 * Worklist skrining BBL jatuh tempo / terlambat lintas bayi.
 * @param {{ unitIds?: number[]|null, cakupan?: 'aktif'|'semua', bolehRahasia?: boolean, status?: string[], sekarang?: string }} o
 */
export async function worklist({ unitIds = null, cakupan = 'aktif', bolehRahasia = false, status = null, sekarang = formatDateTime() } = {}) {
  const AKTIF = "('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI')";
  const unitFilter = unitIds?.length ? ' AND k.unit_id IN (?)' : '';
  const params = [];
  let sql;
  if (cakupan === 'semua') {
    // Bayi umur ≤ 35 hari yang lahir di RS / punya catatan BBL / punya kunjungan (unit) — termasuk yang sudah pulang
    sql = `SELECT DISTINCT p.id FROM pasien p
             LEFT JOIN kunjungan k ON k.pasien_id = p.id AND k.status <> 'BATAL'
            WHERE p.deleted_at IS NULL AND p.is_meninggal = 0 AND p.tanggal_lahir >= CURDATE() - INTERVAL 35 DAY
              ${bolehRahasia ? '' : 'AND p.is_rahasia = 0'}
              AND (p.ibu_pasien_id IS NOT NULL OR k.id IS NOT NULL
                   OR EXISTS (SELECT 1 FROM kia_skrining_bbl s WHERE s.pasien_id = p.id)
                   OR EXISTS (SELECT 1 FROM kia_bbl_esensial e WHERE e.pasien_id = p.id))
              ${unitIds?.length ? 'AND k.unit_id IN (?)' : ''}
            ORDER BY p.id DESC LIMIT 500`;
  } else {
    sql = `SELECT DISTINCT p.id FROM pasien p JOIN kunjungan k ON k.pasien_id = p.id AND k.status IN ${AKTIF}
            WHERE p.deleted_at IS NULL AND p.is_meninggal = 0 AND p.tanggal_lahir >= CURDATE() - INTERVAL 35 DAY
              ${bolehRahasia ? '' : 'AND p.is_rahasia = 0'}${unitFilter}
            ORDER BY p.id DESC LIMIT 500`;
  }
  if (unitIds?.length) params.push(unitIds);
  const ids = (await query(sql, params)).map((r) => Number(r.id));
  if (!ids.length) return [];
  const [pasien, catatan] = await Promise.all([query(`${SELECT_PASIEN} WHERE p.id IN (?)`, [ids]), muatCatatan(ids)]);
  const filterStatus = status?.length ? status : STATUS_PERLU_TINDAKAN;
  const out = [];
  for (const b of pasien) {
    const c = catatan.get(Number(b.id));
    const { info, ringkasan } = hitungRingkasan(b, c, sekarang);
    if (!ringkasan || (!ringkasan.neonatal && !ringkasan.skrining.some((s) => s.kode === 'ROP'))) continue;
    const item = [...ringkasan.esensial, ...ringkasan.skrining, ...ringkasan.kn]
      .filter((x) => filterStatus.includes(x.status))
      .map((x) => ({ kode: x.kode, label: x.label, status: x.status, batas_mulai: x.batas_mulai ?? null, batas_akhir: x.batas_akhir ?? null, catatan: x.catatan ?? null }));
    if (!item.length) continue;
    const aktif = c.kunjungan.find((k) => ['TERDAFTAR', 'MENUNGGU', 'TRIASE', 'DILAYANI'].includes(k.status)) ?? null;
    const akhir = aktif ?? c.kunjungan[0] ?? null;
    out.push({
      pasien_id: b.id,
      no_rm: b.no_rm,
      nama: b.nama,
      jenis_kelamin: b.jenis_kelamin,
      ibu_nama: b.ibu_nama,
      waktu_lahir: info.waktu_lahir,
      umur_jam: ringkasan.umur_jam,
      umur_hari: ringkasan.umur_hari,
      berat_lahir_gram: info.berat_lahir_gram,
      usia_gestasi_minggu: info.usia_gestasi_minggu,
      kunjungan_id: akhir?.id ?? null,
      no_registrasi: akhir?.no_registrasi ?? null,
      kunjungan_aktif: Boolean(aktif),
      unit_nama: akhir?.unit_nama ?? null,
      bpjs_tanpa_bukti_shk: ringkasan.klaim.bpjs && !ringkasan.klaim.bukti_shk,
      terlambat: item.filter((x) => x.status === 'TERLAMBAT').length,
      item,
    });
  }
  // Paling mendesak dulu: jumlah terlambat, lalu batas akhir terdekat.
  const batasTerdekat = (r) => r.item.map((x) => x.batas_akhir ?? '9999').sort()[0];
  return out.sort((a, b) => b.terlambat - a.terlambat || batasTerdekat(a).localeCompare(batasTerdekat(b)));
}

/** Baris ekspor skrining BBL untuk lab/dinkes (periode berdasarkan waktu pengambilan, atau tanggal dibuat bila belum diambil). */
export async function eksporSkrining({ dari, sampai, jenis = null, unitIds = null, bolehRahasia = false }) {
  const params = [dari, sampai];
  if (jenis?.length) params.push(jenis);
  if (unitIds?.length) params.push(unitIds);
  return query(
    `SELECT s.id, s.jenis, s.jenis_lain, s.percobaan_ke, s.status, s.waktu_jadwal, s.waktu_pengambilan, s.umur_jam, s.alasan_tunda, s.lab_tujuan, s.no_spesimen,
            s.waktu_kirim, s.waktu_hasil, s.hasil, s.nilai, s.satuan, s.spo2_tangan, s.spo2_kaki, s.spo2_selisih, s.kramer_zona, s.bilirubin_mg_dl, s.bilirubin_metode,
            s.tindak_lanjut, s.catatan,
            p.no_rm, p.nama AS bayi_nama, p.jenis_kelamin, p.tanggal_lahir, p.jam_lahir,
            ibu.nama AS ibu_nama, ibu.no_rm AS ibu_no_rm, COALESCE(ibu.alamat, p.alamat) AS alamat, COALESCE(ibu.no_hp, p.no_hp) AS no_hp,
            COALESCE(kl.berat_lahir_gram, e.berat_lahir_gram) AS berat_lahir_gram, COALESCE(kl.usia_gestasi_minggu, e.usia_gestasi_minggu) AS usia_gestasi_minggu,
            TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS petugas_nama
       FROM kia_skrining_bbl s
       JOIN pasien p ON p.id = s.pasien_id
       LEFT JOIN pasien ibu ON ibu.id = p.ibu_pasien_id
       LEFT JOIN kia_kelahiran kl ON kl.bayi_pasien_id = p.id
       LEFT JOIN kia_bbl_esensial e ON e.pasien_id = p.id
       LEFT JOIN nakes n ON n.id = s.petugas_id
      WHERE DATE(COALESCE(s.waktu_pengambilan, s.waktu_jadwal, s.created_at)) BETWEEN ? AND ?
        ${jenis?.length ? 'AND s.jenis IN (?)' : ''}
        ${unitIds?.length ? 'AND EXISTS (SELECT 1 FROM kunjungan kx WHERE kx.id = s.kunjungan_id AND kx.unit_id IN (?))' : ''}
        ${bolehRahasia ? '' : 'AND p.is_rahasia = 0'}
      ORDER BY COALESCE(s.waktu_pengambilan, s.waktu_jadwal, s.created_at), s.id`,
    params,
  );
}

/**
 * Data untuk builder SATUSEHAT BBL (satusehat-bbl.js#buildBbl) pada satu kunjungan bayi.
 * Pemanggil (modul satusehat) melengkapi `pasien.ihs`, `ctx.orgId`, `ctx.encounterId` dsb.
 */
export async function dataSatusehatBbl(kunjunganId) {
  const k = await queryOne('SELECT id, pasien_id FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (!k) return null;
  const nakes = 'TRIM(CONCAT_WS(\' \', n.gelar_depan, n.nama, n.gelar_belakang))';
  const [esensial, skrining, kn] = await Promise.all([
    queryOne(`SELECT e.*, n.ihs_id AS vitk_petugas_ihs, ${nakes} AS vitk_petugas_nama FROM kia_bbl_esensial e LEFT JOIN nakes n ON n.id = e.vitk_petugas_id WHERE e.pasien_id = ? AND e.kunjungan_id = ?`, [k.pasien_id, k.id]),
    query(`SELECT s.*, n.ihs_id AS petugas_ihs, ${nakes} AS petugas_nama FROM kia_skrining_bbl s LEFT JOIN nakes n ON n.id = s.petugas_id WHERE s.kunjungan_id = ? AND s.pasien_id = ? ORDER BY s.id`, [k.id, k.pasien_id]),
    query(`SELECT kn.*, n.ihs_id AS petugas_ihs, ${nakes} AS petugas_nama FROM kia_kunjungan_neonatal kn LEFT JOIN nakes n ON n.id = kn.petugas_id WHERE kn.kunjungan_id = ? AND kn.pasien_id = ? ORDER BY kn.waktu`, [k.id, k.pasien_id]),
  ]);
  return { kunjungan_id: k.id, pasien_id: k.pasien_id, esensial, skrining, kn: kn.map(bentukKn) };
}
