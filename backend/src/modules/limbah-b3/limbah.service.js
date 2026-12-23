/**
 * LIMBAH B3 — logika data: stok & lama simpan per TPS (FIFO), validasi saldo, neraca periode,
 * peringatan (izin pihak ketiga & batas simpan).
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict, NotFound } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { batasSimpanEfektif, hariAntara, kg, saldoMinimalSejak, statusIzin, statusSimpan, tanggalTertua } from './limbah.rules.js';

/** Rata-rata timbulan harian (kg) per jenis selama 30 hari terakhir — dasar aturan ≥ 50 kg/hari. */
export async function rataHarianPerJenis(conn) {
  const rows = await query(
    `SELECT jenis_id, SUM(berat_kg) / 30 AS rata FROM limbah_timbulan
      WHERE dibatalkan_at IS NULL AND tanggal > CURDATE() - INTERVAL 30 DAY GROUP BY jenis_id`,
    [],
    conn,
  );
  return new Map(rows.map((r) => [Number(r.jenis_id), Number(r.rata)]));
}

/**
 * Stok per TPS × jenis + lama simpan (hari, FIFO) + batas efektif + status.
 * @param {{ tpsId?:number }} [f]
 */
export async function stokTps({ tpsId } = {}, conn) {
  const params = [];
  let w = '';
  if (tpsId) {
    w = 'WHERE x.tps_id = ?';
    params.push(tpsId);
  }
  const rows = await query(
    `SELECT x.tps_id, x.jenis_id, ROUND(SUM(x.kg), 3) AS stok_kg
       FROM (SELECT tps_id, jenis_id, berat_kg AS kg FROM limbah_timbulan WHERE dibatalkan_at IS NULL
             UNION ALL
             SELECT tps_id, jenis_id, -berat_kg FROM limbah_keluar WHERE dibatalkan_at IS NULL) x
       ${w}
      GROUP BY x.tps_id, x.jenis_id
     HAVING stok_kg > 0.0005`,
    params,
    conn,
  );
  if (!rows.length) return [];
  const rata = await rataHarianPerJenis(conn);
  const jenis = new Map((await query('SELECT * FROM limbah_jenis', [], conn)).map((j) => [Number(j.id), j]));
  const tps = new Map((await query('SELECT * FROM limbah_tps', [], conn)).map((t) => [Number(t.id), t]));
  const hariIni = formatDate();
  const out = [];
  for (const r of rows) {
    const stok = Number(r.stok_kg);
    // Ambil timbulan terbaru dulu sampai menutup stok (sisa stok = timbulan paling baru, FIFO).
    const masuk = await query(
      `SELECT tanggal, berat_kg FROM limbah_timbulan WHERE tps_id = ? AND jenis_id = ? AND dibatalkan_at IS NULL
        ORDER BY tanggal DESC, id DESC LIMIT 2000`,
      [r.tps_id, r.jenis_id],
      conn,
    );
    const tertua = tanggalTertua(masuk, stok);
    const j = jenis.get(Number(r.jenis_id));
    const t = tps.get(Number(r.tps_id));
    const batas = batasSimpanEfektif(j, { berpendingin: t?.berpendingin, rataHarianKg: rata.get(Number(r.jenis_id)) ?? 0 });
    const umur = tertua ? hariAntara(tertua, hariIni) : null;
    out.push({
      tps_id: Number(r.tps_id),
      tps_nama: t?.nama ?? null,
      tps_kode: t?.kode ?? null,
      jenis_id: Number(r.jenis_id),
      kode_limbah: j?.kode_limbah ?? null,
      jenis_nama: j?.nama ?? null,
      kategori_bahaya: j?.kategori_bahaya ?? null,
      karakteristik: j?.karakteristik ?? null,
      stok_kg: kg(stok),
      tanggal_tertua: tertua,
      umur_hari: umur,
      batas_hari: batas.hari,
      dasar_batas: batas.dasar,
      wajib_keluar: tertua ? addHari(tertua, batas.hari) : null,
      status: statusSimpan(umur, batas.hari),
    });
  }
  const urut = { LEWAT: 0, SEGERA: 1, AMAN: 2 };
  return out.sort((a, b) => urut[a.status] - urut[b.status] || (b.umur_hari ?? 0) - (a.umur_hari ?? 0));
}

function addHari(tgl, n) {
  const d = new Date(`${tgl}T00:00:00`);
  d.setDate(d.getDate() + n);
  return formatDate(d);
}

/** Mutasi (+masuk / −keluar) satu TPS × jenis untuk uji saldo. */
async function mutasi(conn, tpsId, jenisId) {
  const rows = await query(
    `SELECT tanggal, berat_kg AS kg FROM limbah_timbulan WHERE tps_id = ? AND jenis_id = ? AND dibatalkan_at IS NULL
     UNION ALL
     SELECT tanggal, -berat_kg FROM limbah_keluar WHERE tps_id = ? AND jenis_id = ? AND dibatalkan_at IS NULL`,
    [tpsId, jenisId, tpsId, jenisId],
    conn,
  );
  return rows.map((r) => ({ tanggal: String(r.tanggal).slice(0, 10), kg: Number(r.kg) }));
}

/**
 * Pastikan perubahan `delta` kg mulai `tanggal` tidak membuat saldo TPS × jenis negatif di tanggal
 * mana pun (mis. mengeluarkan lebih dari yang tersimpan, atau membatalkan timbulan yang sudah keluar).
 * WAJIB dipanggil di dalam transaksi setelah baris TPS dikunci (lockTps).
 */
export async function pastikanSaldo(conn, { tpsId, jenisId, tanggal, delta, label }) {
  const min = saldoMinimalSejak(await mutasi(conn, tpsId, jenisId), tanggal, delta);
  if (min < -0.0005) {
    const saldo = saldoMinimalSejak(await mutasi(conn, tpsId, jenisId), tanggal, 0);
    throw Conflict(`${label}: stok di TPS tidak mencukupi pada/sesudah ${tanggal} (tersedia ${kg(Math.max(0, saldo))} kg, kekurangan ${kg(-min)} kg)`);
  }
}

/** Kunci baris TPS (serialisasi mutasi stok per TPS). */
export async function lockTps(conn, ids) {
  const uniq = [...new Set(ids.map(Number))].sort((a, b) => a - b);
  const rows = await query('SELECT id, nama, aktif FROM limbah_tps WHERE id IN (?) AND deleted_at IS NULL FOR UPDATE', [uniq], conn);
  if (rows.length !== uniq.length) throw NotFound('TPS limbah');
  return new Map(rows.map((r) => [Number(r.id), r]));
}

/**
 * Neraca limbah B3 per jenis untuk periode [dari, sampai] — dasar laporan SPEED KLH/BPLH.
 *   saldo_awal + dihasilkan − (diserahkan + diolah + dimanfaatkan + ditimbun sendiri) = saldo_akhir
 */
export async function neraca(dari, sampai) {
  const rows = await query(
    `SELECT j.id AS jenis_id, j.kode_limbah, j.nama, j.kategori_bahaya, j.karakteristik, j.fase,
            COALESCE(m.awal, 0) - COALESCE(k.awal, 0) AS saldo_awal,
            COALESCE(m.periode, 0) AS dihasilkan,
            COALESCE(k.diserahkan, 0) AS diserahkan,
            COALESCE(k.diolah, 0) AS diolah_sendiri,
            COALESCE(k.dimanfaatkan, 0) AS dimanfaatkan_sendiri,
            COALESCE(k.ditimbun, 0) AS ditimbun_sendiri
       FROM limbah_jenis j
       LEFT JOIN (SELECT jenis_id, SUM(IF(tanggal < ?, berat_kg, 0)) AS awal, SUM(IF(tanggal BETWEEN ? AND ?, berat_kg, 0)) AS periode
                    FROM limbah_timbulan WHERE dibatalkan_at IS NULL AND tanggal <= ? GROUP BY jenis_id) m ON m.jenis_id = j.id
       LEFT JOIN (SELECT jenis_id, SUM(IF(tanggal < ?, berat_kg, 0)) AS awal,
                         SUM(IF(tanggal BETWEEN ? AND ? AND cara = 'DISERAHKAN', berat_kg, 0)) AS diserahkan,
                         SUM(IF(tanggal BETWEEN ? AND ? AND cara = 'DIOLAH_SENDIRI', berat_kg, 0)) AS diolah,
                         SUM(IF(tanggal BETWEEN ? AND ? AND cara = 'DIMANFAATKAN_SENDIRI', berat_kg, 0)) AS dimanfaatkan,
                         SUM(IF(tanggal BETWEEN ? AND ? AND cara = 'DITIMBUN_SENDIRI', berat_kg, 0)) AS ditimbun
                    FROM limbah_keluar WHERE dibatalkan_at IS NULL AND tanggal <= ? GROUP BY jenis_id) k ON k.jenis_id = j.id
      WHERE j.deleted_at IS NULL OR m.jenis_id IS NOT NULL OR k.jenis_id IS NOT NULL
      ORDER BY j.urutan, j.kode_limbah, j.nama`,
    [dari, dari, sampai, sampai, dari, dari, sampai, dari, sampai, dari, sampai, dari, sampai, sampai],
  );
  const baris = rows
    .map((r) => {
      const o = { ...r };
      for (const k of ['saldo_awal', 'dihasilkan', 'diserahkan', 'diolah_sendiri', 'dimanfaatkan_sendiri', 'ditimbun_sendiri']) o[k] = kg(r[k]);
      o.total_dikelola = kg(o.diserahkan + o.diolah_sendiri + o.dimanfaatkan_sendiri + o.ditimbun_sendiri);
      o.saldo_akhir = kg(o.saldo_awal + o.dihasilkan - o.total_dikelola);
      return o;
    })
    .filter((o) => o.saldo_awal || o.dihasilkan || o.total_dikelola);
  const total = {};
  for (const k of ['saldo_awal', 'dihasilkan', 'diserahkan', 'diolah_sendiri', 'dimanfaatkan_sendiri', 'ditimbun_sendiri', 'total_dikelola', 'saldo_akhir']) total[k] = kg(baris.reduce((a, r) => a + r[k], 0));

  // Rincian penyerahan ke pihak ketiga (per jenis × pengangkut × penerima) + daftar manifes.
  const penyerahan = await query(
    `SELECT j.kode_limbah, j.nama AS jenis_nama, pa.nama AS pengangkut, pa.no_izin AS izin_pengangkut, pe.nama AS penerima, pe.no_izin AS izin_penerima,
            COUNT(DISTINCT m.id) AS jumlah_manifest, ROUND(SUM(k.berat_kg), 3) AS berat_kg
       FROM limbah_keluar k JOIN limbah_manifest m ON m.id = k.manifest_id JOIN limbah_jenis j ON j.id = k.jenis_id
       JOIN limbah_pihak pa ON pa.id = m.pengangkut_id JOIN limbah_pihak pe ON pe.id = m.penerima_id
      WHERE k.dibatalkan_at IS NULL AND k.tanggal BETWEEN ? AND ?
      GROUP BY j.id, pa.id, pe.id ORDER BY j.kode_limbah, pa.nama`,
    [dari, sampai],
  );
  const manifest = await query(
    `SELECT m.id, m.no_manifest, m.tanggal_angkut, m.status, m.tanggal_diterima, m.berat_diterima_kg, pa.nama AS pengangkut, pe.nama AS penerima,
            ROUND(SUM(k.berat_kg), 3) AS berat_kg, GROUP_CONCAT(DISTINCT j.kode_limbah ORDER BY j.kode_limbah SEPARATOR ', ') AS kode_limbah
       FROM limbah_manifest m JOIN limbah_pihak pa ON pa.id = m.pengangkut_id JOIN limbah_pihak pe ON pe.id = m.penerima_id
       JOIN limbah_keluar k ON k.manifest_id = m.id AND k.dibatalkan_at IS NULL JOIN limbah_jenis j ON j.id = k.jenis_id
      WHERE m.status <> 'BATAL' AND m.tanggal_angkut BETWEEN ? AND ?
      GROUP BY m.id ORDER BY m.tanggal_angkut, m.id`,
    [dari, sampai],
  );
  const perUnit = await query(
    `SELECT COALESCE(u.nama, '(tanpa unit)') AS unit, j.kode_limbah, ROUND(SUM(t.berat_kg), 3) AS berat_kg
       FROM limbah_timbulan t JOIN limbah_jenis j ON j.id = t.jenis_id LEFT JOIN unit u ON u.id = t.unit_id
      WHERE t.dibatalkan_at IS NULL AND t.tanggal BETWEEN ? AND ?
      GROUP BY u.id, j.id ORDER BY unit, j.kode_limbah`,
    [dari, sampai],
  );
  const hari = hariAntara(dari, sampai) + 1;
  return {
    periode: { dari, sampai, hari },
    baris,
    total,
    rata_harian_kg: kg(total.dihasilkan / Math.max(1, hari)),
    penyerahan: penyerahan.map((r) => ({ ...r, berat_kg: kg(r.berat_kg), jumlah_manifest: Number(r.jumlah_manifest) })),
    manifest: manifest.map((r) => ({ ...r, berat_kg: kg(r.berat_kg) })),
    per_unit: perUnit.map((r) => ({ ...r, berat_kg: kg(r.berat_kg) })),
  };
}

/** Peringatan: izin/kontrak pihak ketiga & batas simpan TPS. */
export async function peringatan() {
  const hariIni = formatDate();
  const pihak = await query('SELECT id, nama, peran, no_izin, izin_berlaku_sampai, no_kontrak, kontrak_berlaku_sampai FROM limbah_pihak WHERE deleted_at IS NULL AND aktif = 1 ORDER BY nama');
  const izin = [];
  for (const p of pihak) {
    const si = statusIzin(p.izin_berlaku_sampai, hariIni);
    if (si.status !== 'BERLAKU') izin.push({ pihak_id: p.id, nama: p.nama, peran: p.peran, dokumen: 'IZIN', nomor: p.no_izin, berlaku_sampai: p.izin_berlaku_sampai, ...si });
    if (p.kontrak_berlaku_sampai) {
      const sk = statusIzin(p.kontrak_berlaku_sampai, hariIni);
      if (sk.status !== 'BERLAKU') izin.push({ pihak_id: p.id, nama: p.nama, peran: p.peran, dokumen: 'KONTRAK', nomor: p.no_kontrak, berlaku_sampai: p.kontrak_berlaku_sampai, ...sk });
    }
  }
  const stok = await stokTps();
  return { izin, simpan: stok.filter((s) => s.status !== 'AMAN') };
}

/** Status izin pihak ketiga yang dipakai di manifes (ditolak bila kedaluwarsa pada tanggal angkut). */
export async function pastikanPihak(conn, id, peranWajib, tanggal, label) {
  const p = await queryOne('SELECT * FROM limbah_pihak WHERE id = ? AND deleted_at IS NULL', [id], conn);
  if (!p || !p.aktif) throw NotFound(label);
  const peran = String(p.peran).split(',');
  if (!peranWajib.some((x) => peran.includes(x))) throw Conflict(`${p.nama} tidak terdaftar sebagai ${peranWajib.join('/').toLowerCase()}`);
  if (String(p.izin_berlaku_sampai).slice(0, 10) < tanggal) throw Conflict(`Izin ${label.toLowerCase()} ${p.nama} (${p.no_izin}) sudah kedaluwarsa per ${String(p.izin_berlaku_sampai).slice(0, 10)} — perbarui data izin atau pilih pihak lain`);
  return p;
}
