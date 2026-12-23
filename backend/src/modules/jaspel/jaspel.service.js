/**
 * Layanan data JASA PELAYANAN berbasis aturan — membaca DB lalu memanggil mesin murni
 * (jaspel.engine.js). Dipakai rute /api/v1/jaspel (module.js).
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { NAMA_PEGAWAI_SQL } from '../sdm/common.js';
import { pegawaiPeriode } from '../penggajian/periode.js';
import { distribusi, hitungPoin } from './jaspel.engine.js';

const pad = (n) => String(n).padStart(2, '0');

/** Bulan layanan (YYYY-MM) untuk periode gaji: geser 0 = bulan yang sama, 1 = bulan sebelumnya. */
export function bulanLayanan(periode, geser = 0) {
  let y = Number(periode.tahun);
  let m = Number(periode.bulan) - Number(geser || 0);
  while (m < 1) {
    m += 12;
    y -= 1;
  }
  return `${y}-${pad(m)}`;
}

export async function aturanAktif(conn) {
  const aturan = await query('SELECT id, nama, layanan_id, kategori_layanan, unit_id FROM jaspel_aturan WHERE aktif = 1 AND deleted_at IS NULL ORDER BY id', [], conn);
  if (!aturan.length) return [];
  const peran = await query('SELECT aturan_id, peran, profesi, persen FROM jaspel_aturan_peran WHERE aturan_id IN (?) ORDER BY urutan, id', [aturan.map((a) => a.id)], conn);
  return aturan.map((a) => ({ ...a, peran: peran.filter((p) => p.aturan_id === a.id).map((p) => ({ peran: p.peran, profesi: p.profesi, persen: Number(p.persen) })) }));
}

/** Konteks indeks: faktor aktif, nilai ref grade/jabatan, nilai khusus pegawai. */
export async function konteksIndeks(conn) {
  const [faktor, ref, khusus] = await Promise.all([
    query('SELECT id, kode, nama, bobot, sumber, nilai_default FROM jaspel_faktor WHERE aktif = 1 ORDER BY urutan, id', [], conn),
    query('SELECT faktor_id, ref_tipe, ref_id, nilai FROM jaspel_faktor_ref', [], conn),
    query('SELECT pegawai_id, faktor_id, nilai FROM jaspel_indeks_pegawai', [], conn),
  ]);
  return {
    faktor: faktor.map((f) => ({ ...f, bobot: Number(f.bobot), nilai_default: Number(f.nilai_default) })),
    ref: new Map(ref.map((r) => [`${r.faktor_id}:${r.ref_tipe}:${r.ref_id}`, Number(r.nilai)])),
    khusus: new Map(khusus.map((r) => [`${r.pegawai_id}:${r.faktor_id}`, Number(r.nilai)])),
  };
}

/** Tindakan bulan layanan + komponen jasa pelayanan tarif (× qty) + nakes per peran. */
export async function tindakanBulan(conn, bulan, sumberPool) {
  const [y, m] = bulan.split('-').map(Number);
  const awal = `${y}-${pad(m)}-01`;
  const akhir = `${y}-${pad(m)}-${pad(new Date(y, m, 0).getDate())}`;
  const dibayar = sumberPool === 'DIBAYAR'
    ? ` AND EXISTS (SELECT 1 FROM tagihan_item ti JOIN tagihan tg ON tg.id = ti.tagihan_id
                    WHERE ti.ref_tipe = 'tindakan' AND ti.ref_id = t.id AND ti.deleted_at IS NULL AND tg.status = 'LUNAS')`
    : '';
  const rows = await query(
    `SELECT t.id, t.layanan_id, l.kategori, t.unit_id, t.pelaksana_id, k.dokter_id AS dpjp_id,
            jo.dokter_operator_id AS operator_id, jo.dokter_anestesi_id AS anestesi_id,
            t.qty * COALESCE((
              SELECT tl.jasa_pelayanan FROM tarif_layanan tl
               WHERE tl.layanan_id = t.layanan_id AND (tl.kelas_id = k.kelas_id OR tl.kelas_id IS NULL) AND tl.berlaku_mulai <= DATE(t.waktu)
               ORDER BY (tl.kelas_id IS NULL), tl.berlaku_mulai DESC LIMIT 1), 0) AS jasa
       FROM tindakan t
       JOIN kunjungan k ON k.id = t.kunjungan_id
       JOIN layanan l ON l.id = t.layanan_id
       LEFT JOIN jadwal_operasi jo ON jo.tindakan_id = t.id AND jo.status <> 'BATAL'
      WHERE t.deleted_at IS NULL AND k.status <> 'BATAL' AND t.waktu >= ? AND t.waktu < DATE_ADD(?, INTERVAL 1 DAY)${dibayar}
      ORDER BY t.id`,
    [awal, akhir],
    conn,
  );
  return rows.map((r) => ({ ...r, jasa: Number(r.jasa) }));
}

/** Pegawai penerima (= pegawai yang digaji pada periode) + profesi nakes + poin. */
export async function pegawaiBerpoin(conn, periode) {
  const [peg, ix] = await Promise.all([pegawaiPeriode(conn, periode), konteksIndeks(conn)]);
  const nakesIds = peg.map((p) => p.nakes_id).filter(Boolean);
  const profesi = new Map(nakesIds.length ? (await query('SELECT id, profesi FROM nakes WHERE id IN (?)', [nakesIds], conn)).map((n) => [n.id, n.profesi]) : []);
  return peg.map((p) => {
    const { poin } = hitungPoin(p, ix.faktor, ix.ref, ix.khusus);
    return {
      id: p.id,
      nama: [p.gelar_depan, `${p.nama}${p.gelar_belakang ? `, ${p.gelar_belakang}` : ''}`].filter(Boolean).join(' '),
      nip: p.nip,
      unit_id: p.unit_id,
      unit_nama: p.unit_nama ?? null,
      jabatan_nama: p.jabatan_nama ?? null,
      nakes_id: p.nakes_id,
      profesi: p.nakes_id ? (profesi.get(p.nakes_id) ?? null) : null,
      poin,
    };
  });
}

export async function getPeriodeGaji(conn, id, { lock = false } = {}) {
  const p = await queryOne(`SELECT * FROM gaji_periode WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id], conn);
  if (!p) throw NotFound('Periode gaji');
  return p;
}

/** Hitung distribusi (tanpa menyimpan). */
export async function hitungDistribusi(conn, periode, { sumber_pool, persen_dibagi, geser_bulan }) {
  const aturan = await aturanAktif(conn);
  if (!aturan.length) throw BadRequest('Belum ada aturan distribusi aktif — penggajian tetap memakai % jasa pelayanan periode');
  const bulan = bulanLayanan(periode, geser_bulan);
  const [tindakan, pegawai] = await Promise.all([tindakanBulan(conn, bulan, sumber_pool), pegawaiBerpoin(conn, periode)]);
  const nakesIds = [...new Set(tindakan.flatMap((t) => [t.pelaksana_id, t.dpjp_id, t.operator_id, t.anestesi_id]).filter(Boolean))];
  const namaNakes = new Map(nakesIds.length ? (await query(`SELECT id, ${NAMA_NAKES_SQL('n')} AS nama FROM nakes n WHERE id IN (?)`, [nakesIds], conn)).map((n) => [n.id, n.nama]) : []);
  const h = distribusi({ tindakan, aturan, pegawai, persenDibagi: persen_dibagi, namaNakes });
  return { ...h, bulan_layanan: bulan, sumber_pool, persen_dibagi: Number(persen_dibagi), geser_bulan: Number(geser_bulan || 0) };
}

/** Distribusi tersimpan untuk periode gaji (null bila belum ditetapkan). */
export async function distribusiTersimpan(gajiPeriodeId, conn) {
  const jp = await queryOne(
    `SELECT jp.*, u.nama AS ditetapkan_nama FROM jaspel_periode jp LEFT JOIN pengguna u ON u.id = jp.ditetapkan_by WHERE jp.gaji_periode_id = ?`,
    [gajiPeriodeId],
    conn,
  );
  if (!jp) return null;
  const hasil = await query(
    `SELECT h.pegawai_id, ${NAMA_PEGAWAI_SQL('p')} AS nama, p.nip, u.nama AS unit_nama, j.nama AS jabatan_nama,
            h.poin, h.langsung, h.tim, h.kebersamaan, h.total, h.jumlah_tindakan
       FROM jaspel_hasil h JOIN sdm_pegawai p ON p.id = h.pegawai_id LEFT JOIN unit u ON u.id = p.unit_id LEFT JOIN sdm_jabatan j ON j.id = p.jabatan_id
      WHERE h.jaspel_periode_id = ? ORDER BY h.total DESC, nama`,
    [jp.id],
    conn,
  );
  const r = typeof jp.ringkasan === 'string' ? JSON.parse(jp.ringkasan) : (jp.ringkasan ?? {});
  const num = (v) => Number(v ?? 0);
  return {
    id: jp.id,
    gaji_periode_id: jp.gaji_periode_id,
    bulan_layanan: jp.bulan_layanan,
    sumber_pool: jp.sumber_pool,
    persen_dibagi: num(jp.persen_dibagi),
    geser_bulan: num(r.geser_bulan),
    jumlah_tindakan: jp.jumlah_tindakan,
    total_jasa: num(jp.total_jasa),
    total_pool: num(jp.total_pool),
    total_tersalur: num(jp.total_tersalur),
    total_tidak_tersalur: num(jp.total_tidak_tersalur),
    per_aturan: r.per_aturan ?? [],
    tidak_tersalur: r.tidak_tersalur ?? [],
    ditetapkan_at: jp.ditetapkan_at,
    ditetapkan_nama: jp.ditetapkan_nama,
    hasil: hasil.map((x) => ({ ...x, poin: num(x.poin), langsung: num(x.langsung), tim: num(x.tim), kebersamaan: num(x.kebersamaan), total: num(x.total) })),
  };
}
