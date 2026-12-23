/**
 * HUTANG — kartu utang pemasok.
 *
 *   GET  /akuntansi/hutang                 daftar (status, q, jatuh tempo)
 *   GET  /akuntansi/hutang/umur?per=       umur utang (berdasarkan jatuh tempo)
 *   GET  /akuntansi/hutang/:id             detail + riwayat pembayaran
 *   POST /akuntansi/hutang                 catat utang manual (Dr akun beban/persediaan / Cr hutang)
 *                                          + opsional pph23 { lawan_id, kode_objek, dpp? } → Cr Utang PPh 23
 *                                            (PAJAK.PPH23) & bukti potong BPPU (N2-08, UU PPh Ps. 23)
 *   POST /akuntansi/hutang/:id/bayar       bayar utang (Dr hutang / Cr kas-bank)
 *   POST /akuntansi/hutang/:id/batal       batalkan utang MANUAL yang belum dibayar (jurnal pembalik + BPPU batal)
 */
import { formatDate } from '../../utils/date.js';
import { Router } from 'express';
import { mintaPersetujuanBila } from '../persetujuan/persetujuan.core.js';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertPeriodeBuka, createJurnal, cr, dr, findActive, resolveAkun, reverseJurnal } from './jurnal.service.js';
import { hitungPotongan } from './pajak.calc.js';
import { batalkanBuktiPotong, buatBuktiPotong, getLawan, getObjek } from './pajak.service.js';
import { toSen, fromSen } from './money.js';
import { nextDailyNo } from '../../core/numbering.js';
import { periksaAnggaran } from '../anggaran/anggaran.service.js';
import { cadanganGiro } from './giro.core.js';
import { assertFakturSiapBayar } from './faktur-pemasok.js';

export const hutangRouter = Router();

/**
 * Tambah `dibayar` di faktur_pemasok (tabel modul logistik) & hitung ulang statusnya. Aman bila tabel tidak ada.
 * `jumlah` negatif = pembayaran dibatalkan.
 */
export async function syncFakturPemasok(conn, penerimaanId, jumlah) {
  const ada = await queryOne("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'faktur_pemasok'", [], conn);
  if (!ada.n) return;
  await query(
    `UPDATE faktur_pemasok SET dibayar = dibayar + ?,
            status = IF(dibayar >= total - retur_total, 'LUNAS', IF(dibayar > 0, 'SEBAGIAN', 'BELUM_LUNAS'))
      WHERE penerimaan_id = ?`,
    [jumlah, penerimaanId],
    conn,
  );
}
const validDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s ?? '')) ? String(s) : formatDate());

hutangRouter.get('/hutang', requirePermission('hutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 'h.tanggal', jatuh_tempo: 'h.jatuh_tempo', sisa: 'h.sisa' }, defaultSort: 'h.jatuh_tempo', defaultDir: 'ASC' });
  const where = ['1=1'];
  const params = [];
  const status = String(req.query.status ?? 'TERBUKA');
  if (status !== 'SEMUA') {
    where.push('h.status = ?');
    params.push(status);
  }
  // Pemasok persis (form bayar kolektif / uang muka / giro: semua utang terbuka satu pemasok).
  if (req.query.pemasok) {
    where.push('h.pemasok = ?');
    params.push(String(req.query.pemasok));
  }
  if (req.query.jatuh_tempo === 'lewat') where.push('h.jatuh_tempo < CURDATE()');
  if (req.query.jatuh_tempo === '7hari') where.push('h.jatuh_tempo BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY)');
  if (paging.search) {
    where.push('(h.pemasok LIKE ? OR h.no_faktur LIKE ? OR h.no_hutang LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count, sum] = await Promise.all([
    query(
      `SELECT h.*, a.kode AS akun_kode, DATEDIFF(CURDATE(), h.jatuh_tempo) AS lewat_hari,
              COALESCE((SELECT SUM(ga.jumlah) FROM giro_alokasi ga JOIN giro g ON g.id = ga.giro_id
                         WHERE ga.ref_tipe = 'hutang' AND ga.ref_id = h.id AND g.status = 'TERDAFTAR'), 0) AS dalam_giro
         FROM hutang h JOIN akun a ON a.id = h.akun_id ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM hutang h ${w}`, params),
    queryOne(`SELECT COALESCE(SUM(h.sisa),0) AS sisa FROM hutang h ${w}`, params),
  ]);
  return ok(res, rows, { ...pageMeta(paging, count.total), total_sisa: Number(sum.sisa) });
});

const BUCKET_HUTANG = [
  { key: 'belum', label: 'Belum jatuh tempo' },
  { key: '1_30', label: 'Lewat 1–30 hari' },
  { key: '31_60', label: 'Lewat 31–60 hari' },
  { key: 'gt_60', label: 'Lewat > 60 hari' },
];

hutangRouter.get('/hutang/umur', requirePermission('hutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const per = validDate(req.query.per);
  const rows = await query(
    `SELECT h.pemasok, DATEDIFF(?, h.jatuh_tempo) AS lewat,
            h.nominal - h.retur - COALESCE((SELECT SUM(hp.jumlah) FROM hutang_pembayaran hp WHERE hp.hutang_id = h.id AND hp.tanggal <= ?
                                             AND (hp.batal = 0 OR hp.batal_tanggal > ?)), 0) AS sisa
       FROM hutang h WHERE h.status <> 'BATAL' AND h.tanggal <= ?`,
    [per, per, per, per],
  );
  const map = new Map();
  for (const r of rows) {
    const sisa = toSen(r.sisa);
    if (sisa <= 0) continue;
    const l = Number(r.lewat);
    const k = l <= 0 ? 'belum' : l <= 30 ? '1_30' : l <= 60 ? '31_60' : 'gt_60';
    if (!map.has(r.pemasok)) map.set(r.pemasok, { pemasok: r.pemasok, belum: 0, '1_30': 0, '31_60': 0, gt_60: 0, total: 0 });
    const g = map.get(r.pemasok);
    g[k] += sisa;
    g.total += sisa;
  }
  const list = [...map.values()].sort((a, b) => b.total - a.total).map((g) => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, typeof v === 'number' ? fromSen(v) : v])));
  const total = Object.fromEntries(['belum', '1_30', '31_60', 'gt_60', 'total'].map((k) => [k, fromSen(list.reduce((a, g) => a + toSen(g[k]), 0))]));
  return ok(res, { per, buckets: BUCKET_HUTANG, rows: list, total });
});

/** Bukti pembayaran utang (cetak /cetak/bayar-hutang/:id): pembayaran + utang + rekening + baris jurnal. */
hutangRouter.get('/hutang/pembayaran/:id', requirePermission('hutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const p = await queryOne(
    `SELECT hp.*, h.no_hutang, h.pemasok, h.no_faktur, h.tanggal AS tanggal_hutang, h.nominal AS nominal_hutang, h.terbayar, h.sisa, h.keterangan AS keterangan_hutang,
            r.nama AS rekening_nama, r.jenis AS rekening_jenis, r.nama_bank, r.no_rekening, j.no_jurnal, j.status AS jurnal_status, u.nama AS dibuat_nama,
            k.no_bukti AS no_kolektif, k.keterangan AS keterangan_kolektif, um.no_uang_muka, g.no_warkat AS giro_no_warkat, g.jenis AS giro_jenis, g.bank AS giro_bank
       FROM hutang_pembayaran hp JOIN hutang h ON h.id = hp.hutang_id LEFT JOIN rekening_kas r ON r.id = hp.rekening_id
       LEFT JOIN jurnal j ON j.id = hp.jurnal_id LEFT JOIN pengguna u ON u.id = hp.created_by
       LEFT JOIN hutang_bayar_kolektif k ON k.id = hp.kolektif_id LEFT JOIN uang_muka_pemasok um ON um.id = hp.uang_muka_id
       LEFT JOIN giro g ON g.id = k.giro_id WHERE hp.id = ?`,
    [paramId(req)],
  );
  if (!p) throw NotFound('Pembayaran utang');
  // Satu voucher (jurnal) bisa melunasi beberapa utang (kolektif / uang muka / giro) → cetak semua rinciannya.
  p.rincian = p.jurnal_id
    ? await query(
        `SELECT hp.id, hp.hutang_id, hp.jumlah, h.no_hutang, h.no_faktur, h.tanggal AS tanggal_hutang, h.jatuh_tempo, h.nominal AS nominal_hutang, h.sisa
           FROM hutang_pembayaran hp JOIN hutang h ON h.id = hp.hutang_id WHERE hp.jurnal_id = ? ORDER BY hp.id`,
        [p.jurnal_id],
      )
    : [];
  p.total_voucher = fromSen(p.rincian.reduce((a, r) => a + toSen(r.jumlah), 0)) || Number(p.jumlah);
  p.baris = p.jurnal_id
    ? await query('SELECT a.kode AS akun_kode, a.nama AS akun_nama, d.debit, d.kredit FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id WHERE d.jurnal_id = ? ORDER BY d.urutan', [p.jurnal_id])
    : [];
  // Persetujuan nilai (bila pembayaran ini lewat pengajuan) → nama penyetuju untuk kolom tanda tangan.
  p.persetujuan = await queryOne(
    `SELECT pn.no_pengajuan, u.nama AS disetujui_nama, pn.diputus_at FROM persetujuan_nilai pn LEFT JOIN pengguna u ON u.id = pn.diputus_oleh
      WHERE pn.jenis = 'BAYAR_HUTANG' AND pn.status = 'DISETUJUI' AND JSON_UNQUOTE(JSON_EXTRACT(pn.hasil, '$.no_jurnal')) = ? LIMIT 1`,
    [p.no_jurnal ?? ''],
  );
  return ok(res, p);
});

hutangRouter.get('/hutang/:id', requirePermission('hutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const h = await queryOne('SELECT h.*, a.kode AS akun_kode, a.nama AS akun_nama FROM hutang h JOIN akun a ON a.id = h.akun_id WHERE h.id = ?', [paramId(req)]);
  if (!h) throw NotFound('Utang');
  h.pembayaran = await query(
    `SELECT hp.*, r.nama AS rekening_nama, j.no_jurnal, k.no_bukti AS no_kolektif, um.no_uang_muka, ub.nama AS batal_nama
       FROM hutang_pembayaran hp LEFT JOIN rekening_kas r ON r.id = hp.rekening_id LEFT JOIN jurnal j ON j.id = hp.jurnal_id
       LEFT JOIN hutang_bayar_kolektif k ON k.id = hp.kolektif_id LEFT JOIN uang_muka_pemasok um ON um.id = hp.uang_muka_id
       LEFT JOIN pengguna ub ON ub.id = hp.batal_oleh WHERE hp.hutang_id = ? ORDER BY hp.tanggal, hp.id`,
    [h.id],
  );
  h.dalam_giro = fromSen(((await cadanganGiro(undefined, 'hutang', [h.id])).get(h.id)) ?? 0);
  h.giro = await query(
    `SELECT g.id, g.no_registrasi, g.jenis, g.no_warkat, g.jatuh_tempo, g.status, ga.jumlah FROM giro_alokasi ga JOIN giro g ON g.id = ga.giro_id
      WHERE ga.ref_tipe = 'hutang' AND ga.ref_id = ? ORDER BY g.id DESC`,
    [h.id],
  );
  return ok(res, h);
});

const hutangSchema = z.object({
  pemasok: zx.str(150, 'Nama pemasok wajib diisi'),
  no_faktur: zx.optStr(60),
  tanggal: zx.date(),
  jatuh_tempo: zx.date(),
  nominal: zx.num(z.number().positive('Nominal harus > 0').max(999_999_999_999)),
  akun_debit_id: zx.id('Akun beban/persediaan wajib dipilih'),
  akun_hutang_id: zx.optId(),
  unit_id: zx.optId(),
  keterangan: zx.optStr(255),
  // PPh 23 atas jasa vendor (bukan barang): dipotong saat utang dicatat (saat terutang).
  pph23: z
    .object({
      lawan_id: zx.id('Lawan transaksi (NPWP vendor) wajib dipilih'),
      kode_objek: z.string().trim().regex(/^24-\d{3}-\d{2}$/, 'Pilih kode objek PPh 23'),
      dpp: zx.optNum(z.number().positive('DPP harus > 0').max(999_999_999_999)),
    })
    .strict()
    .nullable()
    .optional(),
});

hutangRouter.post('/hutang', requirePermission('hutang.kelola'), validate({ body: hutangSchema }), async (req, res) => {
  const b = req.body;
  if (b.jatuh_tempo < b.tanggal) throw BadRequest('Jatuh tempo tidak boleh sebelum tanggal faktur');
  const hasil = await transaction(async (conn) => {
    await assertPeriodeBuka(conn, b.tanggal);
    const akunHutang = b.akun_hutang_id ?? (await resolveAkun(conn, ['HUTANG.SUPPLIER.LOGISTIK', 'HUTANG.SUPPLIER']));
    // PPh 23: utang ke vendor = bruto − PPh; PPh menjadi utang pajak RS (disetor & dilaporkan lewat BPPU).
    let pot = null;
    if (b.pph23) {
      const objek = await getObjek(conn, b.pph23.kode_objek, { jenis: 'PPH23', bukti: 'BPPU' });
      const lawan = await getLawan(b.pph23.lawan_id, conn);
      if (!lawan.aktif) throw Conflict('Lawan transaksi tidak aktif');
      try {
        pot = { objek, lawan, ...hitungPotongan(objek, b.nominal, { dpp: b.pph23.dpp ?? null }) };
      } catch (err) {
        throw new AppError(422, 'VALIDATION_ERROR', err.message, { 'pph23.dpp': err.message });
      }
      if (pot.pph <= 0) throw new AppError(422, 'VALIDATION_ERROR', 'PPh 23 terhitung Rp0 — periksa DPP', { 'pph23.dpp': 'PPh 23 Rp0' });
      if (pot.pph >= b.nominal) throw new AppError(422, 'VALIDATION_ERROR', 'PPh 23 tidak boleh ≥ nominal utang', { 'pph23.dpp': 'Terlalu besar' });
    }
    const netoUtang = pot ? fromSen(toSen(b.nominal) - toSen(pot.pph)) : b.nominal;
    const no = await nextDailyNo(conn, 'HT', new Date(`${b.tanggal}T00:00:00`));
    const ketPph = pot ? `PPh 23 ${pot.objek.kode} dipotong Rp ${pot.pph.toLocaleString('id-ID')}` : null;
    const r = await query(
      `INSERT INTO hutang (no_hutang, sumber, pemasok, no_faktur, tanggal, jatuh_tempo, nominal, akun_id, keterangan) VALUES (?, 'MANUAL', ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.pemasok, b.no_faktur ?? null, b.tanggal, b.jatuh_tempo, netoUtang, akunHutang, [b.keterangan, ketPph].filter(Boolean).join(' · ').slice(0, 255) || null],
      conn,
    );
    const lines = [dr(b.akun_debit_id, b.nominal, { unitId: b.unit_id ?? null }), cr(akunHutang, netoUtang)];
    if (pot) lines.push(cr(await resolveAkun(conn, ['PAJAK.PPH23']), pot.pph, { keterangan: `PPh 23 ${pot.lawan.nama}`.slice(0, 255) }));
    // Paket F2 (N3-20): peringatan/blokir anggaran atas beban/belanja modal yang dicatat.
    const peringatanAnggaran = await periksaAnggaran(conn, { tanggal: b.tanggal, lines });
    const j = await createJurnal(conn, {
      tanggal: b.tanggal,
      sumber: 'HUTANG_MANUAL',
      refTipe: 'hutang',
      refId: r.insertId,
      keterangan: `Utang ${no} — ${b.pemasok}${b.no_faktur ? ` faktur ${b.no_faktur}` : ''}`,
      lines,
      userId: req.user.id,
    });
    let bukti = null;
    if (pot) {
      bukti = await buatBuktiPotong(conn, {
        jenis: 'BPPU', lawan: pot.lawan, objek: pot.objek, bruto: pot.bruto, deemed: pot.deemed, dpp: pot.dpp, tarif: pot.tarif, pph: pot.pph,
        dokumenJenis: 'CommercialInvoice', dokumenNo: b.no_faktur || no, dokumenTanggal: b.tanggal, tanggalPotong: b.tanggal,
        sumber: 'HUTANG', refTipe: 'hutang', refId: r.insertId, jurnalId: j.id, userId: req.user.id,
      });
    }
    return { id: r.insertId, no_hutang: no, nominal: netoUtang, pph23: pot ? pot.pph : 0, bukti_potong: bukti, peringatan_anggaran: peringatanAnggaran };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'hutang', entitasId: hasil.id, data: b });
  return created(res, hasil);
});

const bayarSchema = z.object({
  tanggal: zx.date(),
  jumlah: zx.num(z.number().positive('Jumlah harus > 0')),
  rekening_id: zx.id('Rekening wajib dipilih'),
  referensi: zx.optStr(80),
});

/**
 * Bayar utang (dalam transaksi pemanggil). Di atas batas persetujuan → pengajuan (aksi tidak dijalankan) kecuali
 * `kecuali` (dijalankan oleh pelaksana persetujuan setelah disetujui).
 */
export async function bayarHutang(conn, id, b, userId, { kecuali = false } = {}) {
  await assertPeriodeBuka(conn, b.tanggal);
  const h = await queryOne('SELECT * FROM hutang WHERE id = ? FOR UPDATE', [id], conn);
  if (!h) throw NotFound('Utang');
  if (h.status !== 'TERBUKA') throw Conflict('Utang sudah lunas / batal');
  await assertFakturSiapBayar(conn, [h]);
  if (toSen(b.jumlah) > toSen(h.sisa)) throw Conflict(`Pembayaran melebihi sisa utang (Rp ${Number(h.sisa).toLocaleString('id-ID')})`);
  // Bagian utang yang sudah dibayar dengan giro/cek yang belum cair tidak boleh dibayar lagi.
  const giro = (await cadanganGiro(conn, 'hutang', [id])).get(Number(id)) ?? 0;
  if (giro && toSen(b.jumlah) > toSen(h.sisa) - giro) {
    throw Conflict(`Rp ${fromSen(giro).toLocaleString('id-ID')} dari utang ini sedang dibayar dengan giro/cek yang belum cair — maksimal Rp ${fromSen(toSen(h.sisa) - giro).toLocaleString('id-ID')}`);
  }
  const rek = await queryOne('SELECT * FROM rekening_kas WHERE id = ? AND aktif = 1', [b.rekening_id], conn);
  if (!rek) throw NotFound('Rekening');
  const p = await mintaPersetujuanBila(conn, {
    jenis: 'BAYAR_HUTANG',
    nominal: b.jumlah,
    refTipe: 'hutang',
    refId: id,
    ringkasan: `Bayar utang ${h.no_hutang} — ${h.pemasok} dari ${rek.nama}`,
    data: { ...b, hutang_id: id },
    userId,
    kecuali,
  });
  if (p) return p;
  const j = await createJurnal(conn, {
    tanggal: b.tanggal,
    sumber: 'BAYAR_HUTANG',
    keterangan: `Pembayaran utang ${h.no_hutang} — ${h.pemasok}${b.referensi ? ` (${b.referensi})` : ''}`,
    lines: [dr(h.akun_id, b.jumlah), cr(rek.akun_id, b.jumlah)],
    userId,
  });
  await query('INSERT INTO hutang_pembayaran (hutang_id, tanggal, jumlah, rekening_id, jurnal_id, referensi, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, b.tanggal, b.jumlah, b.rekening_id, j.id, b.referensi ?? null, userId], conn);
  await query("UPDATE hutang SET terbayar = terbayar + ?, status = IF(nominal <= terbayar + retur, 'LUNAS', 'TERBUKA') WHERE id = ?", [b.jumlah, id], conn);
  // Utang dari penerimaan logistik → perbarui faktur pemasok milik modul logistik.
  if (h.ref_tipe === 'logistik_penerimaan') await syncFakturPemasok(conn, h.ref_id, b.jumlah);
  return { jurnal: j, sisa: fromSen(toSen(h.sisa) - toSen(b.jumlah)), no_hutang: h.no_hutang };
}

hutangRouter.post('/hutang/:id/bayar', requirePermission('hutang.kelola'), validate({ body: bayarSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const hasil = await transaction((conn) => bayarHutang(conn, id, b, req.user.id));
  if (hasil.menunggu_persetujuan) {
    await audit(req, { aksi: 'CREATE', entitas: 'persetujuan_nilai', entitasId: hasil.pengajuan_id, data: { jenis: 'BAYAR_HUTANG', hutang_id: id, ...b } });
    return res.status(202).json({ success: true, data: hasil });
  }
  await audit(req, { aksi: 'CREATE', entitas: 'hutang_pembayaran', entitasId: id, data: b });
  return ok(res, hasil);
});

hutangRouter.post('/hutang/:id/batal', requirePermission('hutang.kelola'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict() }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction(async (conn) => {
    const h = await queryOne('SELECT * FROM hutang WHERE id = ? FOR UPDATE', [id], conn);
    if (!h) throw NotFound('Utang');
    if (h.sumber !== 'MANUAL') throw Conflict('Hanya utang yang dicatat manual yang dapat dibatalkan di sini (utang penerimaan barang dikoreksi lewat retur)');
    if (h.status !== 'TERBUKA') throw Conflict(`Utang berstatus ${h.status}`);
    if (toSen(h.terbayar) > 0 || toSen(h.retur) > 0) throw Conflict('Utang sudah dibayar / diretur sebagian — tidak dapat dibatalkan');
    const bp = await queryOne("SELECT id, no_bupot_djp FROM bukti_potong WHERE sumber = 'HUTANG' AND ref_tipe = 'hutang' AND ref_id = ? AND status = 'AKTIF' FOR UPDATE", [id], conn);
    if (bp?.no_bupot_djp) throw Conflict(`Bukti potong PPh 23 sudah diterbitkan di Coretax (${bp.no_bupot_djp}) — batalkan/ganti dulu di Coretax lalu kosongkan nomornya`);
    const j = await findActive(conn, 'HUTANG_MANUAL', 'hutang', id);
    if (j && j.status !== 'POSTED') throw Conflict(`Jurnal utang berstatus ${j.status}`);
    const rev = j ? await reverseJurnal(conn, j.id, { alasan: `Utang ${h.no_hutang} dibatalkan: ${req.body.alasan}`, userId: req.user.id }) : null;
    await query("UPDATE hutang SET status = 'BATAL', keterangan = LEFT(CONCAT(COALESCE(keterangan, ''), ' [BATAL: ', ?, ']'), 255) WHERE id = ?", [req.body.alasan, id], conn);
    if (bp) await batalkanBuktiPotong(conn, bp.id, `Utang ${h.no_hutang} dibatalkan`);
    return { id, status: 'BATAL', jurnal_pembalik: rev };
  });
  await audit(req, { aksi: 'DELETE', entitas: 'hutang', entitasId: id, data: req.body });
  return ok(res, hasil);
});
