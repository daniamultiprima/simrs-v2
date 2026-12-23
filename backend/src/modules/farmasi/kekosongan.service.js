/**
 * PENCATATAN KEKOSONGAN OBAT & PENGGANTIAN BIAYA PASIEN JKN (N2-26).
 *
 * Latar: temuan Ombudsman (Sumut, Papua Barat 2025) — pasien JKN disuruh membeli obat di luar karena
 * obat kosong, tanpa catatan & tanpa penggantian. Dasar: Perpres 82/2018 Ps. 82 & Permenkes 28/2014
 * (faskes menjamin ketersediaan obat paket INA-CBG; peserta tidak boleh dibebani biaya), Permenkes 72/2016
 * (pengelolaan perbekalan farmasi), PP 51/2009 Ps. 24 (penggantian obat oleh apoteker atas persetujuan
 * dokter/pasien).
 *
 * Alur:
 *  1. PENYIAPAN (resep.service.siapkan) — setiap item yang diberikan < jumlah diresepkan WAJIB dicatat:
 *     alasan (stok kosong/kurang/belum tersedia/ditarik-rusak-ED = KEKOSONGAN; atau keputusan klinis /
 *     permintaan pasien / lainnya) + tindak lanjut (tidak ada / DIGANTI obat lain atas persetujuan
 *     dokter / BELI_LUAR).
 *  2. HAK PENGGANTIAN otomatis bila: penjamin kunjungan BPJS + alasan kekosongan + BELI_LUAR + obat
 *     FORNAS atau formularium RS → status MENUNGGU_BUKTI.
 *  3. BUKTI BELI (nota apotek, tanggal, jumlah, nominal, foto nota) dicatat petugas farmasi →
 *     MENUNGGU_VERIFIKASI.
 *  4. VERIFIKASI oleh petugas LAIN (izin obat_kosong.verifikasi) → DISETUJUI (nominal disetujui ≤ nota) /
 *     DITOLAK (beralasan).
 *  5. PEMBAYARAN pengembalian dana oleh KASIR (izin obat_kosong.bayar, bukan verifikator) → DIBAYAR
 *     dengan nomor bukti PGO-YYYYMMDD-NNNN (event `penggantian_obat.dibayar` untuk jurnal kas keluar).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { emitEvent } from '../../core/events.js';
import { pageMeta, parsePaging, likeParam } from '../../core/http.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { capShift } from '../billing/shift.service.js';
import { r2 } from './stok.service.js';

/** Alasan item tidak/sebagian terlayani. `kekosongan` = karena ketersediaan obat (masuk laporan kekosongan). */
export const ALASAN = {
  STOK_KOSONG: { label: 'Stok kosong', kekosongan: true },
  STOK_KURANG: { label: 'Stok tidak mencukupi', kekosongan: true },
  BELUM_TERSEDIA: { label: 'Belum diadakan / belum tersedia', kekosongan: true },
  DITARIK_RUSAK_ED: { label: 'Ditarik / rusak / kedaluwarsa', kekosongan: true },
  KEPUTUSAN_KLINIS: { label: 'Keputusan klinis (dokter/apoteker)', kekosongan: false },
  PERMINTAAN_PASIEN: { label: 'Permintaan pasien (mis. masih punya obat)', kekosongan: false },
  LAINNYA: { label: 'Lainnya', kekosongan: false },
};
export const TINDAK_LANJUT = ['TIDAK_ADA', 'DIGANTI', 'BELI_LUAR'];
export const STATUS_GANTI = ['TIDAK_BERLAKU', 'MENUNGGU_BUKTI', 'MENUNGGU_VERIFIKASI', 'DISETUJUI', 'DIBAYAR', 'DITOLAK'];

const fmtId = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n));

/**
 * Catat kekosongan saat penyiapan (dipanggil di dalam transaksi siapkan).
 * @param {*} conn
 * @param {{ resep: any, items: { id:number, barang_id:number, qty:number|string, qty_diberikan:number }[],
 *           catatan: { item_id:number, alasan:string, tindak_lanjut:string, pengganti_barang_id?:number|null,
 *                      konfirmasi_dokter?:string|null, catatan?:string|null }[], user: any }} p
 */
export async function catatKekosongan(conn, { resep, items, catatan, user }) {
  const kurang = items.filter((i) => r2(i.qty_diberikan) < r2(i.qty));
  const map = new Map();
  for (const c of catatan ?? []) {
    if (map.has(c.item_id)) throw BadRequest('Catatan kekosongan ganda untuk item yang sama');
    map.set(c.item_id, c);
  }
  for (const id of map.keys()) {
    if (!items.some((i) => i.id === id)) throw BadRequest(`Item ${id} bukan bagian dari resep ini`);
    if (!kurang.some((i) => i.id === id)) throw BadRequest('Catatan kekosongan hanya untuk obat yang diberikan kurang dari jumlah diresepkan');
  }
  if (!kurang.length) return [];

  const ids = [...new Set(kurang.map((i) => i.barang_id))];
  const barang = await query(
    `SELECT b.id, b.nama, b.kekuatan, b.is_fornas, f.status AS form_status
       FROM barang b LEFT JOIN formularium_rs f ON f.barang_id = b.id WHERE b.id IN (?)`,
    [ids],
    conn,
  );
  const bMap = new Map(barang.map((b) => [b.id, b]));
  const tanpa = kurang.filter((i) => !map.has(i.id));
  if (tanpa.length) {
    const nama = tanpa.map((i) => bMap.get(i.barang_id)?.nama ?? `item ${i.id}`).join(', ');
    throw new AppError(422, 'KEKOSONGAN_WAJIB', `Catat alasan obat yang diberikan kurang dari resep: ${nama}`, {
      kekosongan: `Alasan wajib untuk: ${nama}`,
      item_ids: tanpa.map((i) => i.id),
    });
  }

  const pj = resep.kunjungan_id
    ? await queryOne('SELECT pj.jenis FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id WHERE k.id = ?', [resep.kunjungan_id], conn)
    : null;
  const penjaminJenis = pj?.jenis ?? 'UMUM';
  const stok = await query(
    `SELECT barang_id, COALESCE(SUM(qty), 0) AS qty FROM stok
      WHERE unit_id = ? AND barang_id IN (?) AND (expired_at IS NULL OR expired_at >= CURDATE()) GROUP BY barang_id`,
    [resep.depo_id, ids],
    conn,
  );
  const sMap = new Map(stok.map((s) => [Number(s.barang_id), Number(s.qty)]));

  const out = [];
  for (const it of kurang) {
    const c = map.get(it.id);
    const def = ALASAN[c.alasan];
    if (!def) throw BadRequest('Alasan tidak dikenal');
    if (!TINDAK_LANJUT.includes(c.tindak_lanjut)) throw BadRequest('Tindak lanjut tidak dikenal');
    const b = bMap.get(it.barang_id);
    const label = b?.nama ?? `item ${it.id}`;
    if (c.alasan === 'LAINNYA' && !c.catatan) throw BadRequest(`Jelaskan alasan "Lainnya" untuk ${label}`);
    if (c.tindak_lanjut === 'DIGANTI') {
      if (!c.pengganti_barang_id) throw BadRequest(`Pilih obat pengganti untuk ${label}`);
      if (Number(c.pengganti_barang_id) === Number(it.barang_id)) throw BadRequest(`Obat pengganti ${label} tidak boleh obat yang sama`);
      if (!c.konfirmasi_dokter) throw BadRequest(`Penggantian ${label} wajib dikonfirmasi dokter/pasien — isi nama yang menyetujui`);
      const pg = await queryOne("SELECT id FROM barang WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND jenis IN ('OBAT','BMHP','ALKES')", [c.pengganti_barang_id], conn);
      if (!pg) throw BadRequest(`Obat pengganti untuk ${label} tidak ditemukan / tidak aktif`);
    } else if (c.pengganti_barang_id) {
      throw BadRequest('Obat pengganti hanya diisi untuk tindak lanjut "Diganti"');
    }
    if (c.tindak_lanjut === 'BELI_LUAR' && !def.kekosongan) {
      throw BadRequest(`Tindak lanjut "Beli di luar" hanya untuk alasan ketersediaan obat (${label})`);
    }
    const isFornas = Number(b?.is_fornas) === 1;
    const isForm = ['FORMULARIUM', 'RESTRIKSI'].includes(b?.form_status);
    const hak = penjaminJenis === 'BPJS' && def.kekosongan && c.tindak_lanjut === 'BELI_LUAR' && (isFornas || isForm);
    const qtyResep = r2(it.qty);
    const qtyBeri = r2(it.qty_diberikan);
    const r = await query(
      `INSERT INTO resep_kekosongan (resep_id, resep_item_id, barang_id, depo_id, pasien_id, kunjungan_id, jenis, qty_resep, qty_diberikan, qty_kurang,
              stok_saat_dicatat, alasan, kekosongan, tindak_lanjut, pengganti_barang_id, konfirmasi_dokter, catatan,
              penjamin_jenis, is_fornas, is_formularium, hak_penggantian, penggantian_status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [resep.id, it.id, it.barang_id, resep.depo_id, resep.pasien_id ?? null, resep.kunjungan_id ?? null, qtyBeri <= 0 ? 'TIDAK_TERLAYANI' : 'SEBAGIAN',
        qtyResep, qtyBeri, r2(qtyResep - qtyBeri), r2(sMap.get(Number(it.barang_id)) ?? 0), c.alasan, def.kekosongan ? 1 : 0, c.tindak_lanjut,
        c.tindak_lanjut === 'DIGANTI' ? c.pengganti_barang_id : null, c.tindak_lanjut === 'DIGANTI' ? c.konfirmasi_dokter : null, c.catatan ?? null,
        penjaminJenis, isFornas ? 1 : 0, isForm ? 1 : 0, hak ? 1 : 0, hak ? 'MENUNGGU_BUKTI' : 'TIDAK_BERLAKU', user?.id ?? null],
      conn,
    );
    out.push({ id: r.insertId, item_id: it.id, hak_penggantian: hak });
  }
  return out;
}

const SELECT_K = `
  SELECT k.*, b.kode AS barang_kode, b.nama AS barang_nama, b.kekuatan, b.satuan,
         pg.nama AS pengganti_nama, pg.kekuatan AS pengganti_kekuatan,
         r.no_resep, r.jenis AS resep_jenis, r.waktu_resep, r.waktu_siap, d.nama AS depo_nama,
         p.no_rm, COALESCE(p.nama, r.nama_pembeli) AS pasien_nama, kj.no_registrasi,
         rp.no_resep AS resep_pengganti_no,
         uc.nama AS dicatat_oleh_nama, ub.nama AS bukti_oleh_nama, uv.nama AS verifikasi_oleh_nama, uy.nama AS bayar_oleh_nama,
         ${NAMA_NAKES_SQL('dk')} AS dokter_nama
    FROM resep_kekosongan k
    JOIN barang b ON b.id = k.barang_id
    JOIN resep r ON r.id = k.resep_id
    JOIN unit d ON d.id = k.depo_id
    LEFT JOIN barang pg ON pg.id = k.pengganti_barang_id
    LEFT JOIN pasien p ON p.id = k.pasien_id
    LEFT JOIN kunjungan kj ON kj.id = k.kunjungan_id
    LEFT JOIN resep rp ON rp.id = k.resep_pengganti_id
    LEFT JOIN nakes dk ON dk.id = r.dokter_id
    LEFT JOIN pengguna uc ON uc.id = k.created_by
    LEFT JOIN pengguna ub ON ub.id = k.bukti_oleh
    LEFT JOIN pengguna uv ON uv.id = k.verifikasi_oleh
    LEFT JOIN pengguna uy ON uy.id = k.bayar_oleh`;

const withLabel = (r) => (r ? { ...r, alasan_label: ALASAN[r.alasan]?.label ?? r.alasan } : r);

/** Catatan kekosongan sebuah resep (untuk drawer resep). */
export async function kekosonganResep(resepId) {
  return (await query(`${SELECT_K} WHERE k.resep_id = ? ORDER BY k.id`, [resepId])).map(withLabel);
}

export async function getKekosongan(id, conn) {
  const r = await queryOne(`${SELECT_K} WHERE k.id = ?`, [id], conn);
  if (!r) throw NotFound('Catatan kekosongan');
  return withLabel(r);
}

/**
 * Daftar catatan kekosongan.
 * @param {Record<string, any>} q  dari, sampai, depo_id, alasan, tindak_lanjut, status (penggantian), hanya_kekosongan, hak, q, page, limit
 * @param {{ depoIds: number[]|null, hanyaHak: boolean }} scope
 */
export async function listKekosongan(q, { depoIds, hanyaHak }) {
  const paging = parsePaging(q, {});
  const where = ['k.created_at >= ? AND k.created_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [q.dari, q.sampai];
  if (Array.isArray(depoIds)) {
    where.push(depoIds.length ? 'k.depo_id IN (?)' : '0 = 1');
    if (depoIds.length) params.push(depoIds);
  }
  if (q.depo_id) {
    where.push('k.depo_id = ?');
    params.push(Number(q.depo_id));
  }
  if (q.alasan) {
    where.push('k.alasan = ?');
    params.push(q.alasan);
  }
  if (q.tindak_lanjut) {
    where.push('k.tindak_lanjut = ?');
    params.push(q.tindak_lanjut);
  }
  if (q.status) {
    where.push('k.penggantian_status = ?');
    params.push(q.status);
  }
  if (q.hanya_kekosongan) where.push('k.kekosongan = 1');
  if (q.hak || hanyaHak) where.push('k.hak_penggantian = 1');
  if (paging.search) {
    const like = likeParam(paging.search);
    where.push('(b.nama LIKE ? OR r.no_resep LIKE ? OR p.no_rm LIKE ? OR p.nama LIKE ? OR k.bayar_no_bukti LIKE ?)');
    params.push(like, like, like, like, like);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`${SELECT_K} ${w} ORDER BY k.id DESC LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(
      `SELECT COUNT(*) AS total FROM resep_kekosongan k JOIN barang b ON b.id = k.barang_id JOIN resep r ON r.id = k.resep_id
         LEFT JOIN pasien p ON p.id = k.pasien_id ${w}`,
      params,
    ),
  ]);
  return { rows: rows.map(withLabel), meta: pageMeta(paging, count.total) };
}

/** Rekap kekosongan untuk dasbor halaman & laporan. */
export async function rekapKekosongan({ dari, sampai, depoIds = null, depoId = null }) {
  const where = ['k.created_at >= ? AND k.created_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [dari, sampai];
  if (Array.isArray(depoIds)) {
    where.push(depoIds.length ? 'k.depo_id IN (?)' : '0 = 1');
    if (depoIds.length) params.push(depoIds);
  }
  if (depoId) {
    where.push('k.depo_id = ?');
    params.push(Number(depoId));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [tot, alasan, obat, ganti, resep] = await Promise.all([
    queryOne(
      `SELECT COUNT(*) AS item, SUM(k.kekosongan = 1) AS item_kosong, COUNT(DISTINCT CASE WHEN k.kekosongan = 1 THEN k.resep_id END) AS resep_kosong,
              SUM(k.kekosongan = 1 AND k.tindak_lanjut = 'BELI_LUAR') AS beli_luar, SUM(k.tindak_lanjut = 'DIGANTI') AS diganti,
              SUM(k.kekosongan = 1 AND k.penjamin_jenis = 'BPJS') AS item_jkn
         FROM resep_kekosongan k ${w}`,
      params,
    ),
    query(`SELECT k.alasan, COUNT(*) AS n FROM resep_kekosongan k ${w} GROUP BY k.alasan ORDER BY n DESC`, params),
    query(
      `SELECT b.id, b.nama, b.kekuatan, b.satuan, b.is_fornas, COUNT(*) AS kejadian, SUM(k.qty_kurang) AS qty_kurang,
              SUM(k.tindak_lanjut = 'BELI_LUAR') AS beli_luar
         FROM resep_kekosongan k JOIN barang b ON b.id = k.barang_id ${w} AND k.kekosongan = 1
        GROUP BY b.id, b.nama, b.kekuatan, b.satuan, b.is_fornas ORDER BY kejadian DESC, qty_kurang DESC LIMIT 15`,
      params,
    ),
    query(
      `SELECT k.penggantian_status AS status, COUNT(*) AS n, COALESCE(SUM(k.beli_nominal), 0) AS nominal_nota,
              COALESCE(SUM(k.nominal_disetujui), 0) AS nominal_disetujui
         FROM resep_kekosongan k ${w} AND k.hak_penggantian = 1 GROUP BY k.penggantian_status`,
      params,
    ),
    queryOne(
      `SELECT COUNT(*) AS n FROM resep r WHERE r.status IN ('DISIAPKAN','DISERAHKAN') AND r.waktu_siap >= ? AND r.waktu_siap < DATE_ADD(?, INTERVAL 1 DAY)
        ${Array.isArray(depoIds) ? (depoIds.length ? 'AND r.depo_id IN (?)' : 'AND 0 = 1') : ''} ${depoId ? 'AND r.depo_id = ?' : ''}`,
      [dari, sampai, ...(Array.isArray(depoIds) && depoIds.length ? [depoIds] : []), ...(depoId ? [Number(depoId)] : [])],
    ),
  ]);
  const n = (v) => Number(v ?? 0);
  const totalResep = n(resep?.n);
  return {
    periode: { dari, sampai },
    jumlah_item: n(tot?.item),
    item_kekosongan: n(tot?.item_kosong),
    resep_terdampak: n(tot?.resep_kosong),
    resep_disiapkan: totalResep,
    // Indikator: % resep dengan ≥ 1 item kosong (semakin kecil semakin baik).
    persen_resep_terdampak: totalResep ? Math.round((n(tot?.resep_kosong) / totalResep) * 10000) / 100 : null,
    beli_luar: n(tot?.beli_luar),
    diganti: n(tot?.diganti),
    item_jkn: n(tot?.item_jkn),
    per_alasan: alasan.map((a) => ({ alasan: a.alasan, label: ALASAN[a.alasan]?.label ?? a.alasan, n: n(a.n) })),
    obat_tersering: obat.map((o) => ({ ...o, kejadian: n(o.kejadian), qty_kurang: n(o.qty_kurang), beli_luar: n(o.beli_luar), is_fornas: n(o.is_fornas) })),
    penggantian: ganti.map((g) => ({ status: g.status, n: n(g.n), nominal_nota: n(g.nominal_nota), nominal_disetujui: n(g.nominal_disetujui) })),
  };
}

async function lock(conn, id) {
  const r = await queryOne('SELECT * FROM resep_kekosongan WHERE id = ? FOR UPDATE', [id], conn);
  if (!r) throw NotFound('Catatan kekosongan');
  return r;
}

/** Catat bukti pembelian di luar (pasien JKN berhak penggantian). */
export async function catatBukti(id, b, user) {
  return transaction(async (conn) => {
    const k = await lock(conn, id);
    if (!k.hak_penggantian) throw Conflict('Item ini tidak termasuk hak penggantian biaya pasien JKN');
    if (!['MENUNGGU_BUKTI', 'MENUNGGU_VERIFIKASI'].includes(k.penggantian_status)) throw Conflict(`Penggantian berstatus ${k.penggantian_status}, bukti tidak dapat diubah`);
    const tglCatat = String(k.created_at).slice(0, 10);
    if (b.beli_tanggal < tglCatat) throw BadRequest(`Tanggal beli tidak boleh sebelum obat dinyatakan kosong (${tglCatat})`);
    if (b.beli_tanggal > formatDate()) throw BadRequest('Tanggal beli tidak boleh melebihi hari ini');
    if (r2(b.beli_qty) > r2(k.qty_kurang)) throw BadRequest(`Jumlah yang diganti maksimal sebanyak kekurangan (${fmtId(k.qty_kurang)})`);
    if (b.lampiran_id) {
      const l = await queryOne("SELECT id FROM lampiran WHERE id = ? AND entitas = 'resep_kekosongan' AND entitas_id = ? AND deleted_at IS NULL", [b.lampiran_id, id], conn);
      if (!l) throw BadRequest('Lampiran nota tidak ditemukan untuk catatan ini');
    }
    await query(
      `UPDATE resep_kekosongan SET beli_apotek = ?, beli_no_nota = ?, beli_tanggal = ?, beli_qty = ?, beli_nominal = ?, beli_lampiran_id = ?,
              bukti_oleh = ?, bukti_at = NOW(), penggantian_status = 'MENUNGGU_VERIFIKASI' WHERE id = ?`,
      [b.beli_apotek, b.beli_no_nota, b.beli_tanggal, r2(b.beli_qty), b.beli_nominal, b.lampiran_id ?? null, user.id, id],
      conn,
    );
    return getKekosongan(id, conn);
  });
}

/** Verifikasi penggantian (empat mata: bukan petugas yang mencatat bukti). */
export async function verifikasi(id, { setuju, nominal_disetujui, catatan }, user) {
  const out = await transaction(async (conn) => {
    const k = await lock(conn, id);
    if (!k.hak_penggantian) throw Conflict('Item ini tidak termasuk hak penggantian biaya pasien JKN');
    if (setuju) {
      if (k.penggantian_status !== 'MENUNGGU_VERIFIKASI') throw Conflict(k.penggantian_status === 'MENUNGGU_BUKTI' ? 'Bukti pembelian belum dicatat' : `Penggantian berstatus ${k.penggantian_status}`);
      if (Number(k.bukti_oleh) === Number(user.id)) throw Conflict('Verifikasi harus dilakukan petugas lain (bukan pencatat bukti)');
      const nominal = nominal_disetujui ?? Number(k.beli_nominal);
      if (!(nominal > 0)) throw BadRequest('Nominal disetujui harus lebih dari 0');
      if (nominal > Number(k.beli_nominal)) throw BadRequest('Nominal disetujui tidak boleh melebihi nominal nota');
      await query(
        "UPDATE resep_kekosongan SET penggantian_status = 'DISETUJUI', nominal_disetujui = ?, verifikasi_oleh = ?, verifikasi_at = NOW(), verifikasi_catatan = ? WHERE id = ?",
        [nominal, user.id, catatan ?? null, id],
        conn,
      );
    } else {
      if (!['MENUNGGU_BUKTI', 'MENUNGGU_VERIFIKASI'].includes(k.penggantian_status)) throw Conflict(`Penggantian berstatus ${k.penggantian_status}`);
      if (!catatan) throw BadRequest('Alasan penolakan wajib diisi');
      if (k.bukti_oleh && Number(k.bukti_oleh) === Number(user.id)) throw Conflict('Verifikasi harus dilakukan petugas lain (bukan pencatat bukti)');
      await query(
        "UPDATE resep_kekosongan SET penggantian_status = 'DITOLAK', nominal_disetujui = NULL, verifikasi_oleh = ?, verifikasi_at = NOW(), verifikasi_catatan = ? WHERE id = ?",
        [user.id, catatan, id],
        conn,
      );
    }
    return getKekosongan(id, conn);
  });
  if (setuju) emitEvent('penggantian_obat.disetujui', { kekosonganId: id });
  return out;
}

/** Kasir menyerahkan pengembalian dana (bukan verifikator yang sama). */
export async function bayar(id, { metode, referensi, penerima }, user) {
  const out = await transaction(async (conn) => {
    const k = await lock(conn, id);
    if (k.penggantian_status !== 'DISETUJUI') throw Conflict(k.penggantian_status === 'DIBAYAR' ? 'Penggantian sudah dibayar' : 'Penggantian belum disetujui');
    if (Number(k.verifikasi_oleh) === Number(user.id)) throw Conflict('Pembayaran harus oleh kasir lain (bukan verifikator)');
    if (metode === 'TRANSFER' && !referensi) throw BadRequest('No. referensi transfer wajib diisi');
    const shiftId = await capShift(conn, user.id, metode);
    const no = await nextDailyNo(conn, 'PGO');
    await query(
      "UPDATE resep_kekosongan SET penggantian_status = 'DIBAYAR', bayar_no_bukti = ?, bayar_metode = ?, bayar_referensi = ?, bayar_penerima = ?, bayar_oleh = ?, bayar_at = ?, bayar_shift_id = ? WHERE id = ?",
      [no, metode, referensi ?? null, penerima, user.id, formatDateTime(), shiftId, id],
      conn,
    );
    return getKekosongan(id, conn);
  });
  emitEvent('penggantian_obat.dibayar', { kekosonganId: id, nominal: Number(out.nominal_disetujui), metode });
  return out;
}

/** Tautkan resep baru yang memuat obat pengganti (tindak lanjut DIGANTI). */
export async function tautkanResepPengganti(id, resepId) {
  return transaction(async (conn) => {
    const k = await lock(conn, id);
    if (k.tindak_lanjut !== 'DIGANTI') throw Conflict('Hanya untuk tindak lanjut "Diganti"');
    if (!resepId) {
      await query('UPDATE resep_kekosongan SET resep_pengganti_id = NULL WHERE id = ?', [id], conn);
      return getKekosongan(id, conn);
    }
    const r = await queryOne('SELECT id, pasien_id, status, waktu_resep FROM resep WHERE id = ?', [resepId], conn);
    if (!r) throw NotFound('Resep pengganti');
    if (Number(r.id) === Number(k.resep_id)) throw BadRequest('Resep pengganti tidak boleh resep yang sama');
    if (!k.pasien_id || Number(r.pasien_id) !== Number(k.pasien_id)) throw BadRequest('Resep pengganti harus milik pasien yang sama');
    if (r.status === 'BATAL') throw BadRequest('Resep pengganti sudah dibatalkan');
    const ada = await queryOne('SELECT 1 AS x FROM resep_item WHERE resep_id = ? AND barang_id = ?', [resepId, k.pengganti_barang_id], conn);
    if (!ada) throw BadRequest('Resep tersebut tidak memuat obat pengganti yang dicatat');
    await query('UPDATE resep_kekosongan SET resep_pengganti_id = ? WHERE id = ?', [resepId, id], conn);
    return getKekosongan(id, conn);
  });
}

/**
 * Peringatan stok kritis obat FORNAS / formularium RS di sebuah depo.
 *  KOSONG  : stok layak 0 untuk obat yang dikelola depo (pernah ada batch / dipakai / tercatat kosong)
 *  KRITIS  : stok ≤ stok minimum, atau cukup < `hari` hari menurut rata-rata pemakaian 30 hari
 */
export async function stokKritis(depoId, { hari = 3 } = {}) {
  const rows = await query(
    `SELECT b.id, b.kode, b.nama, b.kekuatan, b.satuan, b.is_fornas, f.status AS formularium, b.stok_minimum,
            COALESCE(s.qty, 0) AS stok, COALESCE(m.keluar, 0) AS keluar_30,
            (SELECT COUNT(*) FROM resep_kekosongan k WHERE k.barang_id = b.id AND k.depo_id = ? AND k.kekosongan = 1
                AND k.created_at >= NOW() - INTERVAL 7 DAY) AS kosong_7hari
       FROM barang b
       LEFT JOIN formularium_rs f ON f.barang_id = b.id
       LEFT JOIN (SELECT barang_id, SUM(qty) AS qty FROM stok WHERE unit_id = ? AND (expired_at IS NULL OR expired_at >= CURDATE()) GROUP BY barang_id) s ON s.barang_id = b.id
       LEFT JOIN (SELECT barang_id, -SUM(qty) AS keluar FROM stok_mutasi WHERE unit_id = ? AND jenis IN ('KELUAR','TRANSFER_KELUAR')
                   AND created_at >= NOW() - INTERVAL 30 DAY GROUP BY barang_id) m ON m.barang_id = b.id
      WHERE b.deleted_at IS NULL AND b.aktif = 1 AND b.jenis = 'OBAT'
        AND (b.is_fornas = 1 OR f.status IN ('FORMULARIUM','RESTRIKSI'))
        -- Hanya obat yang memang dikelola depo ini (pernah ada batch / dipakai 30 hari / tercatat kosong 30 hari).
        AND (COALESCE(m.keluar, 0) > 0 OR EXISTS (SELECT 1 FROM stok sx WHERE sx.unit_id = ? AND sx.barang_id = b.id)
             OR EXISTS (SELECT 1 FROM resep_kekosongan kx WHERE kx.depo_id = ? AND kx.barang_id = b.id AND kx.created_at >= NOW() - INTERVAL 30 DAY))
      HAVING stok <= stok_minimum OR stok <= 0 OR (keluar_30 > 0 AND stok < keluar_30 / 30 * ?)
      ORDER BY stok <= 0 DESC, (CASE WHEN keluar_30 > 0 THEN stok / (keluar_30 / 30) ELSE 9999 END), b.nama
      LIMIT 200`,
    [depoId, depoId, depoId, depoId, depoId, hari],
  );
  return rows.map((r) => {
    const harian = Number(r.keluar_30) / 30;
    const stok = Number(r.stok);
    return {
      ...r,
      stok,
      keluar_30: Number(r.keluar_30),
      kosong_7hari: Number(r.kosong_7hari),
      cukup_hari: harian > 0 ? Math.floor((stok / harian) * 10) / 10 : null,
      tingkat: stok <= 0 ? 'KOSONG' : 'KRITIS',
    };
  });
}
