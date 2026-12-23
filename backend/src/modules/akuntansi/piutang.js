/**
 * PIUTANG — buku pembantu & cadangan kerugian kredit (CKPN).
 *
 *   GET  /akuntansi/piutang                  daftar (status, porsi, penjamin, status klaim, q)
 *   GET  /akuntansi/piutang/umur?per=        umur piutang per penjamin (0–30, 31–60, 61–90, 91–180, >180 hari)
 *   GET  /akuntansi/piutang/:id              kartu piutang (pembayaran)
 *   POST /akuntansi/piutang/penerimaan       terima pembayaran piutang penjamin/pasien (alokasi banyak tagihan)
 *   GET  /akuntansi/piutang/ckpn?per=        pratinjau CKPN (matriks provisi)
 *   POST /akuntansi/piutang/ckpn             posting penyesuaian CKPN per akhir bulan
 */
import { formatDate } from '../../utils/date.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { EFEKTIF, assertPeriodeBuka, createJurnal, cr, dr, resolveAkun } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { getPengaturanAkt } from './coa.js';
import { catatDariPenerimaanPiutang, sinkronPenyelesaianInvoice } from '../kontrak/invoice.service.js';
import { akunPotonganPenjamin, catatPotonganPenerimaan, validasiPotonganPenerimaan } from './piutang-hapus.js';
import { cadanganGiro } from './giro.core.js';

export const piutangRouter = Router();

export const BUCKETS = [
  { key: '0_30', label: '0–30 hari', min: 0, max: 30 },
  { key: '31_60', label: '31–60 hari', min: 31, max: 60 },
  { key: '61_90', label: '61–90 hari', min: 61, max: 90 },
  { key: '91_180', label: '91–180 hari', min: 91, max: 180 },
  { key: 'gt_180', label: '> 180 hari', min: 181, max: Infinity },
];
export const bucketOf = (hari) => BUCKETS.find((b) => hari >= b.min && hari <= b.max)?.key ?? 'gt_180';
const validDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s ?? '')) ? String(s) : formatDate());

piutangRouter.get('/piutang', requirePermission('piutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 'p.tanggal', sisa: 'p.sisa', jatuh_tempo: 'p.jatuh_tempo' }, defaultSort: 'p.tanggal', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  const status = String(req.query.status ?? 'TERBUKA');
  if (status !== 'SEMUA') {
    where.push('p.status = ?');
    params.push(status);
  }
  for (const [k, col] of [['porsi', 'p.porsi'], ['penjamin_id', 'p.penjamin_id'], ['status_klaim', 'p.status_klaim']]) {
    if (req.query[k]) {
      where.push(`${col} = ?`);
      params.push(String(req.query[k]));
    }
  }
  if (paging.search) {
    where.push('(t.no_tagihan LIKE ? OR ps.nama LIKE ? OR ps.no_rm LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  const from = `FROM piutang p LEFT JOIN tagihan t ON t.id = p.tagihan_id LEFT JOIN pasien ps ON ps.id = p.pasien_id
                LEFT JOIN penjamin pj ON pj.id = p.penjamin_id JOIN akun a ON a.id = p.akun_id`;
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count, sum] = await Promise.all([
    query(
      `SELECT p.*, t.no_tagihan, ps.nama AS pasien_nama, ps.no_rm, pj.nama AS penjamin_nama, a.kode AS akun_kode, a.nama AS akun_nama,
              DATEDIFF(CURDATE(), p.tanggal) AS umur_hari,
              COALESCE((SELECT SUM(ga.jumlah) FROM giro_alokasi ga JOIN giro g ON g.id = ga.giro_id
                         WHERE ga.ref_tipe = 'piutang' AND ga.ref_id = p.id AND g.status = 'TERDAFTAR'), 0) AS dalam_giro
         ${from} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${from} ${w}`, params),
    queryOne(`SELECT COALESCE(SUM(p.sisa),0) AS sisa ${from} ${w}`, params),
  ]);
  return ok(res, rows, { ...pageMeta(paging, count.total), total_sisa: Number(sum.sisa) });
});

/** Umur piutang per penjamin pada tanggal `per` (berdasarkan tanggal piutang). */
export async function umurPiutang(per) {
  // Sisa per tanggal `per` = nominal − pembayaran s.d. per − penghapusan. Penghapusan/potongan lewat menu Piutang
  // (piutang_penghapusan) yang bertanggal SETELAH per belum mengurangi; selisih klaim BPJS dianggap terjadi saat dicatat.
  const rows = await query(
    `SELECT p.id, p.porsi, p.penjamin_id, COALESCE(pj.nama, 'Pasien (pribadi)') AS penjamin, COALESCE(pj.jenis, 'UMUM') AS jenis,
            p.status_klaim, DATEDIFF(?, p.tanggal) AS umur,
            p.nominal - (p.dihapus - COALESCE((SELECT SUM(h.jumlah) FROM piutang_penghapusan h WHERE h.piutang_id = p.id AND h.status = 'POSTED' AND h.tanggal > ?), 0))
              - COALESCE((SELECT SUM(pp.jumlah) FROM piutang_pembayaran pp WHERE pp.piutang_id = p.id AND pp.batal = 0 AND pp.tanggal <= ?), 0) AS sisa
       FROM piutang p LEFT JOIN penjamin pj ON pj.id = p.penjamin_id
      WHERE p.status <> 'BATAL' AND p.tanggal <= ?`,
    [per, per, per, per],
  );
  const map = new Map();
  const total = Object.fromEntries(BUCKETS.map((b) => [b.key, 0]));
  for (const r of rows) {
    const sisa = toSen(r.sisa);
    if (sisa <= 0) continue;
    const key = r.porsi === 'PASIEN' ? 'PASIEN' : `PJ${r.penjamin_id}`;
    if (!map.has(key)) map.set(key, { penjamin: r.porsi === 'PASIEN' ? 'Pasien (pribadi)' : r.penjamin, jenis: r.porsi === 'PASIEN' ? 'UMUM' : r.jenis, ...Object.fromEntries(BUCKETS.map((b) => [b.key, 0])), total: 0, jumlah: 0 });
    const g = map.get(key);
    const b = bucketOf(Number(r.umur));
    g[b] += sisa;
    g.total += sisa;
    g.jumlah += 1;
    total[b] += sisa;
  }
  const conv = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' && k !== 'jumlah' ? fromSen(v) : v]));
  const list = [...map.values()].sort((a, b) => b.total - a.total).map(conv);
  return { per, buckets: BUCKETS.map(({ key, label }) => ({ key, label })), rows: list, total: conv({ ...total, total: Object.values(total).reduce((a, v) => a + v, 0) }) };
}

piutangRouter.get('/piutang/umur', requirePermission('piutang.lihat', 'akuntansi.lihat'), async (req, res) => ok(res, await umurPiutang(validDate(req.query.per))));

piutangRouter.get('/piutang/ckpn', requirePermission('piutang.lihat', 'akuntansi.lihat'), async (req, res) => ok(res, await hitungCkpn(validDate(req.query.per))));

/** Matriks provisi: target cadangan = Σ sisa per umur × persen; penyesuaian = target − saldo cadangan saat ini. */
async function hitungCkpn(per, conn) {
  const umur = await umurPiutang(per);
  const persen = await getPengaturanAkt('ckpn', conn);
  const baris = BUCKETS.map((b) => {
    const sisa = toSen(umur.total[b.key]);
    const p = Number(persen[b.key] ?? 0);
    return { key: b.key, label: b.label, sisa: fromSen(sisa), persen: p, cadangan: fromSen(Math.round((sisa * p) / 100)) };
  });
  const target = baris.reduce((a, r) => a + toSen(r.cadangan), 0);
  const akunCad = await resolveAkun(conn, ['CKPN.CADANGAN']);
  const s = await queryOne(
    `SELECT COALESCE(SUM(d.kredit) - SUM(d.debit), 0) AS saldo FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
      WHERE d.akun_id = ? AND j.status IN ${EFEKTIF} AND j.tanggal <= ?`,
    [akunCad, per],
    conn,
  );
  const saldo = toSen(s.saldo);
  return { per, baris, target: fromSen(target), saldo_cadangan: fromSen(saldo), penyesuaian: fromSen(target - saldo), akunCad };
}

piutangRouter.post('/piutang/ckpn', requirePermission('piutang.kelola'), validate({ body: z.object({ per: zx.date() }) }), async (req, res) => {
  const per = req.body.per;
  const hasil = await transaction(async (conn) => {
    await assertPeriodeBuka(conn, per);
    const h = await hitungCkpn(per, conn);
    const adj = toSen(h.penyesuaian);
    if (!adj) return { ...h, jurnal: null };
    const beban = await resolveAkun(conn, ['CKPN.BEBAN']);
    const refId = Number(per.slice(0, 4) + per.slice(5, 7));
    const j = await createJurnal(conn, {
      tanggal: per,
      jenis: 'PENYESUAIAN',
      sumber: 'CKPN',
      refTipe: 'periode',
      refId,
      keterangan: `Penyesuaian cadangan kerugian kredit per ${per}`,
      // adj > 0: tambah cadangan (Dr beban / Cr cadangan); adj < 0: pemulihan (kebalikannya).
      lines: [dr(beban, fromSen(adj)), cr(h.akunCad, fromSen(adj))],
      userId: req.user.id,
    });
    return { ...h, jurnal: j };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'ckpn', entitasId: per, data: { penyesuaian: hasil.penyesuaian } });
  return ok(res, hasil);
});

piutangRouter.get('/piutang/:id', requirePermission('piutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const id = paramId(req);
  const p = await queryOne(
    `SELECT p.*, t.no_tagihan, t.kunjungan_id, ps.nama AS pasien_nama, ps.no_rm, pj.nama AS penjamin_nama, a.kode AS akun_kode, a.nama AS akun_nama
       FROM piutang p LEFT JOIN tagihan t ON t.id = p.tagihan_id LEFT JOIN pasien ps ON ps.id = p.pasien_id
       LEFT JOIN penjamin pj ON pj.id = p.penjamin_id JOIN akun a ON a.id = p.akun_id WHERE p.id = ?`,
    [id],
  );
  if (!p) throw NotFound('Piutang');
  p.pembayaran = await query(
    `SELECT pp.*, j.no_jurnal FROM piutang_pembayaran pp LEFT JOIN jurnal j ON j.id = pp.jurnal_id WHERE pp.piutang_id = ? ORDER BY pp.tanggal, pp.id`,
    [id],
  );
  return ok(res, p);
});

const penerimaanSchema = z.object({
  tanggal: zx.date(),
  rekening_id: zx.id('Rekening penerima wajib dipilih'),
  referensi: zx.optStr(80),
  keterangan: zx.optStr(200),
  // potongan: selisih yang disepakati tidak dibayar penjamin (≤ batas tanpa persetujuan) → Dr POTONGAN.PENJAMIN.
  alokasi: z.array(z.object({ piutang_id: zx.id(), jumlah: zx.num(z.number().positive('Jumlah harus > 0')), potongan: zx.optNum() })).min(1).max(500),
});

/**
 * Penerimaan piutang penjamin/perusahaan (dalam transaksi pemanggil): satu jurnal Dr kas-bank / Cr piutang (+ potongan),
 * kartu piutang & invoice penjamin tertaut diperbarui. Dipakai menu Piutang dan pencairan giro/cek MASUK (`giroId`:
 * cadangan giro itu sendiri tidak dihitung).
 */
export async function terimaPiutang(conn, b, userId, { giroId = null } = {}) {
  const ids = b.alokasi.map((a) => a.piutang_id);
  if (new Set(ids).size !== ids.length) throw BadRequest('Satu piutang hanya boleh muncul sekali dalam alokasi');
  await assertPeriodeBuka(conn, b.tanggal);
  const rek = await queryOne('SELECT * FROM rekening_kas WHERE id = ? AND aktif = 1', [b.rekening_id], conn);
  if (!rek) throw NotFound('Rekening');
  // Kunci baris piutang agar dua penerimaan bersamaan tidak melebihi sisa.
  const rows = await query('SELECT * FROM piutang WHERE id IN (?) FOR UPDATE', [ids], conn);
  const pjIds = [...new Set(rows.map((r) => r.penjamin_id).filter(Boolean))];
  const bpjs = new Set(pjIds.length ? (await query("SELECT id FROM penjamin WHERE id IN (?) AND jenis = 'BPJS'", [pjIds], conn)).map((r) => r.id) : []);
  // Bagian piutang yang sudah dibayar dengan giro/cek yang belum cair tidak boleh diterima lagi.
  const cadangan = await cadanganGiro(conn, 'piutang', ids, { kecualiGiroId: giroId });
  let total = 0;
  let totalPotongan = 0;
  const lines = [];
  for (const a of b.alokasi) {
    const p = rows.find((r) => r.id === a.piutang_id);
    if (!p) throw NotFound(`Piutang #${a.piutang_id}`);
    if (p.status !== 'TERBUKA') throw Conflict(`Piutang #${p.id} tidak terbuka`);
    // Porsi PASIEN dari tagihan kasir dilunasi lewat Kasir (pembayaran → jurnal & kartu piutang).
    // Bila diterima di sini, tagihan tetap "belum lunas" di kasir → kasir bisa menagih lagi dan
    // kartu piutang menjadi lebih bayar (layar sudah hanya menampilkan porsi penjamin; API belum).
    if (p.porsi === 'PASIEN' && p.tagihan_id) throw Conflict(`Piutang #${p.id} adalah porsi pasien — terima pembayarannya melalui menu Kasir`);
    // Piutang klaim BPJS dilunasi lewat modul Klaim (status DIBAYAR → Dr Kas / Cr Piutang + selisih).
    // Bila juga diterima di sini, pelunasan klaim mencatat nominal penuh lagi → kas tercatat dua kali
    // dan "selisih klaim" menjadi keuntungan semu.
    if (p.status_klaim || bpjs.has(p.penjamin_id)) throw Conflict(`Piutang #${p.id} adalah piutang klaim BPJS — catat pelunasannya melalui menu Klaim`);
    const jml = toSen(a.jumlah);
    const pot = toSen(a.potongan ?? 0);
    if (pot < 0) throw BadRequest('Potongan tidak boleh negatif');
    if (jml + pot > toSen(p.sisa)) throw Conflict(`Alokasi piutang #${p.id}${pot ? ' + potongan' : ''} melebihi sisa (Rp ${Number(p.sisa).toLocaleString('id-ID')})`);
    const giro = cadangan.get(Number(p.id)) ?? 0;
    if (giro && jml + pot > toSen(p.sisa) - giro) {
      throw Conflict(`Piutang #${p.id}: Rp ${fromSen(giro).toLocaleString('id-ID')} sedang dibayar dengan giro/cek yang belum cair — maksimal Rp ${fromSen(toSen(p.sisa) - giro).toLocaleString('id-ID')}`);
    }
    if (pot) {
      await validasiPotonganPenerimaan(conn, p, pot);
      totalPotongan += pot;
      lines.push(dr(await akunPotonganPenjamin(conn), fromSen(pot), { penjaminId: p.penjamin_id }));
    }
    total += jml;
    lines.push(cr(p.akun_id, fromSen(jml + pot), { penjaminId: p.penjamin_id }));
  }
  lines.unshift(dr(rek.akun_id, fromSen(total)));
  const j = await createJurnal(conn, {
    tanggal: b.tanggal,
    jenis: 'UMUM',
    sumber: 'PENERIMAAN_PIUTANG',
    keterangan: b.keterangan || `Penerimaan piutang${b.referensi ? ` ref ${b.referensi}` : ''}${totalPotongan ? ` (potongan Rp ${fromSen(totalPotongan).toLocaleString('id-ID')})` : ''}`,
    lines,
    userId,
  });
  const dicatat = [];
  for (const a of b.alokasi) {
    const pp = await query('INSERT INTO piutang_pembayaran (piutang_id, tanggal, jumlah, jurnal_id, referensi) VALUES (?, ?, ?, ?, ?)', [a.piutang_id, b.tanggal, a.jumlah, j.id, b.referensi ?? null], conn);
    await query("UPDATE piutang SET terbayar = terbayar + ?, status = IF(nominal <= terbayar + dihapus, 'LUNAS', 'TERBUKA') WHERE id = ?", [a.jumlah, a.piutang_id], conn);
    dicatat.push({ ppId: pp.insertId, piutangId: a.piutang_id, jumlah: a.jumlah });
  }
  // Tagihan yang sudah ditagihkan lewat invoice kolektif penjamin → otomatis tercatat sebagai
  // pembayaran invoice (tanpa jurnal baru) agar penerimaan yang sama tidak dicatat lagi di menu invoice.
  const invoice = await catatDariPenerimaanPiutang(conn, { jurnalId: j.id, tanggal: b.tanggal, referensi: b.referensi ?? null, rekeningId: rek.id, alokasi: dicatat }, userId);
  // Potongan: dicatat setelah pembayaran invoice tertaut (sisa invoice belum dikurangi potongan saat pengecekan).
  const potongan = [];
  for (const a of b.alokasi) {
    const pot = toSen(a.potongan ?? 0);
    if (!pot) continue;
    const p = rows.find((r) => r.id === a.piutang_id);
    potongan.push(await catatPotonganPenerimaan(conn, { piutang: p, potonganSen: pot, tanggal: b.tanggal, jurnalId: j.id, referensi: b.referensi ?? null, keterangan: `Potongan bayar penjamin — penerimaan ${j.no_jurnal}${b.keterangan ? `: ${b.keterangan}` : ''}` }, userId));
  }
  if (potongan.length) await sinkronPenyelesaianInvoice(conn, b.alokasi.filter((a) => toSen(a.potongan ?? 0)).map((a) => a.piutang_id));
  return { jurnal: j, total: fromSen(total), potongan: fromSen(totalPotongan), bukti_potongan: potongan, invoice };
}

piutangRouter.post('/piutang/penerimaan', requirePermission('piutang.kelola'), validate({ body: penerimaanSchema }), async (req, res) => {
  const b = req.body;
  const hasil = await transaction((conn) => terimaPiutang(conn, b, req.user.id));
  await audit(req, { aksi: 'CREATE', entitas: 'penerimaan_piutang', entitasId: hasil.jurnal.id, data: { total: hasil.total, jumlah: b.alokasi.length } });
  return ok(res, hasil);
});
