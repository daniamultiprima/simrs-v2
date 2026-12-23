/**
 * LAYANAN CICILAN / JANJI BAYAR PIUTANG PASIEN (N3-10).
 *
 * Alur: kasir MENGAJUKAN jadwal atas SISA tagihan FINAL (nominal dihitung server) → petugas keuangan LAIN
 * menyetujui/menolak (pemisahan tugas) → pasien membayar angsuran di KASIR seperti biasa (kuitansi,
 * jurnal Dr Kas / Cr Piutang pasien tidak berubah) → event pembayaran.dibuat/batal memicu sinkron():
 * Σ pembayaran sah dengan id > baseline dialokasikan ulang ke angsuran berurutan (idempoten, pembatalan
 * kuitansi ikut terkoreksi). Tagihan lunas → rencana LUNAS.
 * Pengingat jatuh tempo (H-n & lewat tempo, sekali per angsuran) lewat notifikasi pemicu CICILAN_JATUH_TEMPO
 * (izin notifikasi pasien & opt-out tetap berlaku — notifikasi.service.js).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { likeParam, pageMeta, parsePaging } from '../../core/http.js';
import { formatDate } from '../../utils/date.js';
import { hitung } from '../billing/billing.service.js';
import { picuUntukPasien, rupiah } from '../notifikasi/notifikasi.service.js';
import { alokasi, BUCKET_UMUR, bucketLewat, cekJadwal, susunJadwal } from './cicilan.calc.js';

const SELECT_TAGIHAN = `
  SELECT t.*, COALESCE(k.pasien_id, r.pasien_id, ab.pasien_id) AS pasien_id, ps.nama AS pasien_nama, ps.no_rm, k.no_registrasi, k.jenis AS kunjungan_jenis
    FROM tagihan t
    LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
    LEFT JOIN resep r ON r.id = t.resep_id
    LEFT JOIN alat_bantu_klaim ab ON ab.tagihan_id = t.id
    LEFT JOIN pasien ps ON ps.id = COALESCE(k.pasien_id, r.pasien_id, ab.pasien_id)`;

export async function infoTagihan(tagihanId, conn, { kunci = false } = {}) {
  if (kunci) await queryOne('SELECT id FROM tagihan WHERE id = ? FOR UPDATE', [tagihanId], conn);
  const t = await queryOne(`${SELECT_TAGIHAN} WHERE t.id = ?`, [tagihanId], conn);
  if (!t) throw NotFound('Tagihan');
  return { ...t, ...hitung(t) };
}

/** Tagihan yang boleh dicicil (FINAL, sisa > 0, belum punya rencana berjalan). */
export async function kandidat(q = '') {
  const where = ["t.status = 'FINAL'", '(t.total - t.diskon - t.ditanggung - t.dibayar) > 0', "NOT EXISTS (SELECT 1 FROM cicilan_rencana c WHERE c.tagihan_id = t.id AND c.status IN ('DIAJUKAN','AKTIF'))"];
  const params = [];
  if (q) {
    where.push('(t.no_tagihan LIKE ? OR ps.nama LIKE ? OR ps.no_rm LIKE ?)');
    params.push(likeParam(q), likeParam(q), likeParam(q));
  }
  const rows = await query(`${SELECT_TAGIHAN} WHERE ${where.join(' AND ')} ORDER BY t.id DESC LIMIT 30`, params);
  return rows.map((t) => {
    const h = hitung(t);
    return { value: t.id, label: `${t.no_tagihan} — ${t.pasien_nama ?? '-'} (sisa Rp ${h.sisa.toLocaleString('id-ID')})`, tagihan_id: t.id, no_tagihan: t.no_tagihan, pasien_nama: t.pasien_nama, no_rm: t.no_rm, sisa: h.sisa };
  });
}

async function angsuranRencana(rencanaId, conn) {
  const rows = await query('SELECT * FROM cicilan_angsuran WHERE rencana_id = ? ORDER BY ke', [rencanaId], conn);
  return rows.map((a) => ({ ...a, jatuh_tempo: String(a.jatuh_tempo).slice(0, 10), nominal: Number(a.nominal), terbayar: Number(a.terbayar), sisa: Number(a.nominal) - Number(a.terbayar) }));
}

export async function detail(id, conn) {
  const r = await queryOne(
    `SELECT c.*, t.no_tagihan, t.status AS tagihan_status, ps.nama AS pasien_nama, ps.no_rm, ps.no_hp,
            ua.nama AS diajukan_nama, ud.nama AS diputuskan_nama
       FROM cicilan_rencana c JOIN tagihan t ON t.id = c.tagihan_id LEFT JOIN pasien ps ON ps.id = c.pasien_id
       LEFT JOIN pengguna ua ON ua.id = c.diajukan_by LEFT JOIN pengguna ud ON ud.id = c.diputuskan_by
      WHERE c.id = ?`,
    [id],
    conn,
  );
  if (!r) throw NotFound('Rencana cicilan');
  const angsuran = await angsuranRencana(id, conn);
  const pembayaran = await query(
    `SELECT b.id, b.no_kwitansi, b.metode, b.jumlah, b.waktu, b.dibatalkan_at FROM pembayaran b
      WHERE b.tagihan_id = ? AND b.id > ? ORDER BY b.id`,
    [r.tagihan_id, r.baseline_pembayaran_id],
    conn,
  );
  const t = await infoTagihan(r.tagihan_id, conn);
  const terbayar = angsuran.reduce((a, x) => a + x.terbayar, 0);
  return {
    ...r,
    total: Number(r.total),
    terbayar,
    sisa: Number(r.total) - terbayar,
    sisa_tagihan: t.sisa,
    selisih_tagihan: ['DIAJUKAN', 'AKTIF'].includes(r.status) && t.sisa !== Number(r.total) - terbayar,
    angsuran,
    pembayaran: pembayaran.map((b) => ({ ...b, jumlah: Number(b.jumlah) })),
  };
}

export async function daftar(q = {}) {
  const paging = parsePaging(q, { sortable: { diajukan: 'c.diajukan_at', total: 'c.total' }, defaultSort: 'c.diajukan_at', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  const STATUS = ['DIAJUKAN', 'AKTIF', 'DITOLAK', 'LUNAS', 'BATAL'];
  if (q.status && STATUS.includes(String(q.status))) {
    where.push('c.status = ?');
    params.push(String(q.status));
  }
  if (q.lewat === '1') where.push("EXISTS (SELECT 1 FROM cicilan_angsuran a WHERE a.rencana_id = c.id AND a.status <> 'LUNAS' AND a.jatuh_tempo < CURDATE())");
  if (paging.search) {
    where.push('(c.no_rencana LIKE ? OR t.no_tagihan LIKE ? OR ps.nama LIKE ? OR ps.no_rm LIKE ?)');
    params.push(...Array(4).fill(likeParam(paging.search)));
  }
  const from = 'FROM cicilan_rencana c JOIN tagihan t ON t.id = c.tagihan_id LEFT JOIN pasien ps ON ps.id = c.pasien_id';
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT c.id, c.no_rencana, c.tagihan_id, c.status, c.total, c.jumlah_angsuran, c.diajukan_at, c.jaminan_jenis, t.no_tagihan, ps.nama AS pasien_nama, ps.no_rm,
              (SELECT COALESCE(SUM(a.terbayar), 0) FROM cicilan_angsuran a WHERE a.rencana_id = c.id) AS terbayar,
              (SELECT MIN(a.jatuh_tempo) FROM cicilan_angsuran a WHERE a.rencana_id = c.id AND a.status <> 'LUNAS') AS jatuh_tempo_berikut,
              (SELECT COUNT(*) FROM cicilan_angsuran a WHERE a.rencana_id = c.id AND a.status <> 'LUNAS' AND a.jatuh_tempo < CURDATE()) AS angsuran_lewat
         ${from} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${from} ${w}`, params),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, total: Number(r.total), terbayar: Number(r.terbayar), sisa: Number(r.total) - Number(r.terbayar), jatuh_tempo_berikut: r.jatuh_tempo_berikut ? String(r.jatuh_tempo_berikut).slice(0, 10) : null })),
    meta: pageMeta(paging, count.total),
  };
}

/**
 * Ajukan rencana cicilan.
 * @param {{ tagihan_id:number, alasan:string, jumlah_angsuran?:number, mulai?:string, interval?:string,
 *           angsuran?:{jatuh_tempo:string, nominal:number}[], jaminan_jenis?:string, jaminan_keterangan?:string|null,
 *           penanggung_nama?:string|null, penanggung_hubungan?:string|null, penanggung_hp?:string|null }} b
 */
export async function ajukan(b, userId) {
  return transaction(async (conn) => {
    const t = await infoTagihan(b.tagihan_id, conn, { kunci: true });
    if (t.status !== 'FINAL') throw Conflict(t.status === 'LUNAS' ? 'Tagihan sudah lunas' : 'Hanya tagihan berstatus FINAL yang dapat dicicil (finalkan tagihan dulu)');
    if (t.sisa <= 0) throw Conflict('Tagihan tidak memiliki sisa yang harus dibayar');
    const ada = await queryOne("SELECT no_rencana FROM cicilan_rencana WHERE tagihan_id = ? AND status IN ('DIAJUKAN','AKTIF')", [t.id], conn);
    if (ada) throw Conflict(`Tagihan ini sudah memiliki rencana cicilan berjalan (${ada.no_rencana})`);
    const online = await queryOne("SELECT order_id FROM pembayaran_online WHERE tagihan_id = ? AND status = 'MENUNGGU' LIMIT 1", [t.id], conn);
    if (online) throw Conflict(`Masih ada pembayaran online yang menunggu (${online.order_id}) — selesaikan/batalkan dulu`);
    const hariIni = formatDate();
    let jadwal;
    if (b.angsuran?.length) {
      jadwal = b.angsuran.map((a, i) => ({ ke: i + 1, jatuh_tempo: a.jatuh_tempo, nominal: Math.round(Number(a.nominal)) }));
    } else {
      try {
        jadwal = susunJadwal({ total: t.sisa, jumlah: b.jumlah_angsuran, mulai: b.mulai ?? hariIni, interval: b.interval ?? 'BULANAN' });
      } catch (err) {
        throw new AppError(422, 'VALIDATION_ERROR', err.message, { jumlah_angsuran: err.message });
      }
    }
    const salah = cekJadwal(jadwal, t.sisa, hariIni);
    if (salah) throw new AppError(422, 'VALIDATION_ERROR', salah, { angsuran: salah });
    const baseline = (await queryOne('SELECT COALESCE(MAX(id), 0) AS id FROM pembayaran WHERE tagihan_id = ?', [t.id], conn)).id;
    const no = await nextDailyNo(conn, 'CCL');
    const r = await query(
      `INSERT INTO cicilan_rencana (no_rencana, tagihan_id, pasien_id, total, jumlah_angsuran, baseline_pembayaran_id, alasan, jaminan_jenis, jaminan_keterangan,
                                    penanggung_nama, penanggung_hubungan, penanggung_hp, diajukan_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, t.id, t.pasien_id ?? null, t.sisa, jadwal.length, baseline, b.alasan, b.jaminan_jenis ?? 'TIDAK_ADA', b.jaminan_keterangan ?? null,
        b.penanggung_nama ?? null, b.penanggung_hubungan ?? null, b.penanggung_hp ?? null, userId],
      conn,
    );
    for (const a of jadwal) await query('INSERT INTO cicilan_angsuran (rencana_id, ke, jatuh_tempo, nominal) VALUES (?, ?, ?, ?)', [r.insertId, a.ke, a.jatuh_tempo, a.nominal], conn);
    return { id: r.insertId, no_rencana: no, total: t.sisa, angsuran: jadwal };
  });
}

/** Setujui / tolak (bukan pengaju, kecuali Super Admin). */
export async function putuskan(id, { setuju, catatan }, user) {
  const out = await transaction(async (conn) => {
    const r = await queryOne('SELECT * FROM cicilan_rencana WHERE id = ? FOR UPDATE', [id], conn);
    if (!r) throw NotFound('Rencana cicilan');
    if (r.status !== 'DIAJUKAN') throw Conflict(`Rencana berstatus ${r.status}`);
    if (Number(r.diajukan_by) === Number(user.id) && !(user.izin ?? []).includes('*')) throw Forbidden('Persetujuan harus oleh petugas lain (bukan pengaju) — pemisahan tugas');
    if (!setuju && !catatan) throw new AppError(422, 'VALIDATION_ERROR', 'Alasan penolakan wajib diisi', { catatan: 'Wajib diisi' });
    if (setuju) {
      const t = await infoTagihan(r.tagihan_id, conn, { kunci: true });
      if (t.status !== 'FINAL' && t.status !== 'LUNAS') throw Conflict(`Tagihan berstatus ${t.status} — rencana tidak dapat disetujui`);
    }
    await query('UPDATE cicilan_rencana SET status = ?, diputuskan_by = ?, diputuskan_at = NOW(), catatan_keputusan = ? WHERE id = ?', [
      setuju ? 'AKTIF' : 'DITOLAK', user.id, catatan ?? null, id,
    ], conn);
    return { tagihanId: r.tagihan_id };
  });
  if (setuju) await sinkron(out.tagihanId);
  return detail(id);
}

export async function batal(id, alasan, user) {
  await transaction(async (conn) => {
    const r = await queryOne('SELECT * FROM cicilan_rencana WHERE id = ? FOR UPDATE', [id], conn);
    if (!r) throw NotFound('Rencana cicilan');
    if (!['DIAJUKAN', 'AKTIF'].includes(r.status)) throw Conflict(`Rencana berstatus ${r.status}`);
    await query("UPDATE cicilan_rencana SET status = 'BATAL', dibatalkan_by = ?, alasan_batal = ? WHERE id = ?", [user.id, alasan, id], conn);
  });
  return detail(id);
}

/**
 * Hitung ulang alokasi pembayaran ke angsuran rencana AKTIF/LUNAS sebuah tagihan. Idempoten.
 * Dipanggil setelah pembayaran kasir dibuat/dibatalkan (event) & saat rencana disetujui.
 */
export async function sinkron(tagihanId) {
  return transaction(async (conn) => {
    const r = await queryOne("SELECT * FROM cicilan_rencana WHERE tagihan_id = ? AND status IN ('AKTIF','LUNAS') ORDER BY id DESC LIMIT 1 FOR UPDATE", [tagihanId], conn);
    if (!r) return null;
    const bayar = await queryOne('SELECT COALESCE(SUM(jumlah), 0) AS n FROM pembayaran WHERE tagihan_id = ? AND id > ? AND dibatalkan_at IS NULL', [tagihanId, r.baseline_pembayaran_id], conn);
    const angsuran = await angsuranRencana(r.id, conn);
    const hasil = alokasi(angsuran, Number(bayar.n));
    for (const h of hasil) {
      const a = angsuran.find((x) => x.ke === h.ke);
      if (a.terbayar !== h.terbayar || a.status !== h.status) {
        await query("UPDATE cicilan_angsuran SET terbayar = ?, status = ?, lunas_at = IF(? = 'LUNAS', COALESCE(lunas_at, NOW()), NULL) WHERE id = ?", [h.terbayar, h.status, h.status, a.id], conn);
      }
    }
    const t = await queryOne('SELECT status FROM tagihan WHERE id = ?', [tagihanId], conn);
    const lunas = hasil.every((h) => h.status === 'LUNAS') || t?.status === 'LUNAS';
    const status = lunas ? 'LUNAS' : 'AKTIF';
    if (status !== r.status) await query('UPDATE cicilan_rencana SET status = ?, lunas_at = ? WHERE id = ?', [status, lunas ? new Date() : null, r.id], conn);
    return { id: r.id, status, terbayar: hasil.reduce((a, h) => a + h.terbayar, 0) };
  });
}

/** Umur piutang pasien per pasien: angsuran (rencana AKTIF) menurut jatuh tempo + piutang pasien tanpa rencana. */
export async function agingPasien(per = formatDate()) {
  const [angs, piutang] = await Promise.all([
    query(
      `SELECT c.pasien_id, ps.nama, ps.no_rm, c.id AS rencana_id, DATEDIFF(?, a.jatuh_tempo) AS lewat, a.nominal - a.terbayar AS sisa
         FROM cicilan_angsuran a JOIN cicilan_rencana c ON c.id = a.rencana_id LEFT JOIN pasien ps ON ps.id = c.pasien_id
        WHERE c.status = 'AKTIF' AND a.status <> 'LUNAS'`,
      [per],
    ),
    query(
      `SELECT p.pasien_id, ps.nama, ps.no_rm, DATEDIFF(?, p.jatuh_tempo) AS lewat, p.sisa
         FROM piutang p LEFT JOIN pasien ps ON ps.id = p.pasien_id
        WHERE p.porsi = 'PASIEN' AND p.status = 'TERBUKA' AND p.sisa > 0
          AND NOT EXISTS (SELECT 1 FROM cicilan_rencana c WHERE c.tagihan_id = p.tagihan_id AND c.status = 'AKTIF')`,
      [per],
    ),
  ]);
  const map = new Map();
  const tambah = (r, cicilan) => {
    const key = r.pasien_id ?? 0;
    if (!map.has(key)) map.set(key, { pasien_id: r.pasien_id ?? null, nama: r.nama ?? '(tanpa data pasien)', no_rm: r.no_rm ?? null, ...Object.fromEntries(BUCKET_UMUR.map((b) => [b.key, 0])), total: 0, rencana: new Set(), tanpa_rencana: 0 });
    const g = map.get(key);
    const sisa = Math.round(Number(r.sisa));
    if (sisa <= 0) return;
    g[bucketLewat(r.lewat)] += sisa;
    g.total += sisa;
    if (cicilan) g.rencana.add(r.rencana_id);
    else g.tanpa_rencana += sisa;
  };
  for (const r of angs) tambah(r, true);
  for (const r of piutang) tambah(r, false);
  const rows = [...map.values()].filter((g) => g.total > 0).map((g) => ({ ...g, rencana: g.rencana.size })).sort((a, b) => b.total - a.total);
  const total = Object.fromEntries([...BUCKET_UMUR.map((b) => b.key), 'total'].map((k) => [k, rows.reduce((a, g) => a + g[k], 0)]));
  return { per, buckets: BUCKET_UMUR, rows, total };
}

// ---------------------------------------------------------------------------
// Pengingat jatuh tempo
// ---------------------------------------------------------------------------
const tglId = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-');
  return `${d}-${m}-${y}`;
};

/**
 * Antrikan pengingat: H-`hari` sebelum jatuh tempo (ref cicilan_h) & sekali saat sudah lewat (ref cicilan_lewat).
 * Idempoten per angsuran (UNIQUE template_kode+ref_tipe+ref_id+kanal di notifikasi_antrian).
 */
export async function prosesPengingat({ hari = 3, now = new Date() } = {}) {
  const hariIni = formatDate(now);
  const rows = await query(
    `SELECT a.id, a.ke, a.jatuh_tempo, a.nominal - a.terbayar AS sisa, c.pasien_id, t.no_tagihan,
            IF(a.jatuh_tempo < ?, 'cicilan_lewat', 'cicilan_h') AS jenis
       FROM cicilan_angsuran a JOIN cicilan_rencana c ON c.id = a.rencana_id JOIN tagihan t ON t.id = c.tagihan_id
      WHERE c.status = 'AKTIF' AND a.status <> 'LUNAS' AND c.pasien_id IS NOT NULL
        AND (a.jatuh_tempo BETWEEN ? AND DATE_ADD(?, INTERVAL ? DAY) OR a.jatuh_tempo < ?)
        AND a.jatuh_tempo >= DATE_SUB(?, INTERVAL 30 DAY)
      ORDER BY a.jatuh_tempo LIMIT 500`,
    [hariIni, hariIni, hariIni, hari, hariIni, hariIni],
  );
  let antri = 0;
  for (const r of rows) {
    const hasil = await picuUntukPasien({
      pemicu: 'CICILAN_JATUH_TEMPO',
      pasienId: r.pasien_id,
      data: { ke: r.ke, no_tagihan: r.no_tagihan, nominal: rupiah(r.sisa), jatuh_tempo: tglId(r.jatuh_tempo) },
      refTipe: r.jenis,
      refId: r.id,
    });
    antri += hasil.filter((h) => h.id).length;
  }
  return { diperiksa: rows.length, diantrikan: antri };
}

export function cekBadanBayar(b) {
  if (!b.angsuran?.length && !b.jumlah_angsuran) throw BadRequest('Isi jumlah angsuran atau jadwal angsuran');
}
