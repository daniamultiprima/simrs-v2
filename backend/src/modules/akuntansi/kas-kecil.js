/**
 * KAS KECIL (IMPREST) — dana tetap per rekening KAS.
 *
 *   GET   /akuntansi/kas-kecil                          daftar + saldo buku, bon belum diganti, pengisian menunggu
 *   POST  /akuntansi/kas-kecil                          bentuk kas kecil (rekening KAS, dana tetap, rekening sumber)
 *   PATCH /akuntansi/kas-kecil/:id                      ubah dana tetap / batas / sumber / pemegang / aktif
 *   GET   /akuntansi/kas-kecil/:id                      detail: bon belum diganti, riwayat pengisian & opname
 *   POST  /akuntansi/kas-kecil/:id/keluar               bon pengeluaran (BKK: Dr beban / Cr kas kecil) — persetujuan KAS_KELUAR
 *   POST  /akuntansi/kas-kecil/:id/pengisian            ajukan pengisian kembali (bon belum diganti diklaim)
 *   GET   /akuntansi/kas-kecil/pengisian/:id            rekap pengisian (cetak)
 *   POST  /akuntansi/kas-kecil/pengisian/:id/setujui    pengguna LAIN (kasbank.kelola) → transfer sumber → kas kecil
 *   POST  /akuntansi/kas-kecil/pengisian/:id/tolak      ditolak (bon dilepas, bisa diajukan ulang)
 *   POST  /akuntansi/kas-kecil/pengisian/:id/batal      dibatalkan pengaju
 *   POST  /akuntansi/kas-kecil/:id/opname               hitung fisik; selisih → jurnal DIAJUKAN (Persetujuan Jurnal)
 *
 * Jumlah pengisian = dana tetap − saldo buku saat DISETUJUI (bukan jumlah bon): selisih kas, bon yang dibatalkan,
 * atau kas masuk lain otomatis ikut terkoreksi; rekap menampilkan bila jumlah bon ≠ jumlah pengisian.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { nextDailyNo } from '../../core/numbering.js';
import { mintaPersetujuanBila } from '../persetujuan/persetujuan.core.js';
import { assertPeriodeBuka, createJurnal, cr, dr, resolveAkun } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { buatTransaksiKas, saldoAkunSen } from './kasbank.js';
import { formatDate } from '../../utils/date.js';

export const kasKecilRouter = Router();
const rupiah = (sen) => `Rp ${fromSen(sen).toLocaleString('id-ID')}`;

/** Bon kas kecil yang belum diganti (belum diklaim pengisian) & jurnalnya masih POSTED. */
const SQL_BON_TERBUKA = `FROM transaksi_kas t JOIN jurnal j ON j.id = t.jurnal_id
  WHERE t.kas_kecil_id = ? AND t.jenis = 'KELUAR' AND t.pengisian_id IS NULL AND j.status = 'POSTED'`;

async function kunciKasKecil(conn, id) {
  const kk = await queryOne(
    `SELECT k.*, r.akun_id, r.nama AS rekening_nama, rs.nama AS sumber_nama FROM kas_kecil k JOIN rekening_kas r ON r.id = k.rekening_id
       JOIN rekening_kas rs ON rs.id = k.rekening_sumber_id WHERE k.id = ? FOR UPDATE`,
    [id],
    conn,
  );
  if (!kk) throw NotFound('Kas kecil');
  return kk;
}

async function ringkas(conn, kk) {
  const saldo = await saldoAkunSen(conn, kk.akun_id);
  const bon = await queryOne(`SELECT COUNT(*) AS n, COALESCE(SUM(t.jumlah), 0) AS total ${SQL_BON_TERBUKA}`, [kk.id], conn);
  const menunggu = await queryOne("SELECT id, no_pengisian, jumlah_isi FROM kas_kecil_pengisian WHERE kas_kecil_id = ? AND status = 'DIAJUKAN' LIMIT 1", [kk.id], conn);
  return {
    saldo_buku: fromSen(saldo),
    bon_belum_diganti: Number(bon.n),
    total_bon_belum_diganti: Number(bon.total),
    perlu_diisi: fromSen(Math.max(0, toSen(kk.dana_tetap) - saldo)),
    persen_terpakai: Number(kk.dana_tetap) > 0 ? Math.round((1 - saldo / toSen(kk.dana_tetap)) * 1000) / 10 : 0,
    pengisian_menunggu: menunggu ?? null,
  };
}

kasKecilRouter.get('/kas-kecil', requirePermission('kaskecil.lihat', 'kasbank.lihat', 'akuntansi.lihat'), async (_req, res) => {
  const rows = await query(
    `SELECT k.*, r.akun_id, r.nama AS rekening_nama, r.kode AS rekening_kode, rs.nama AS sumber_nama, u.nama AS pemegang_nama, un.nama AS unit_nama
       FROM kas_kecil k JOIN rekening_kas r ON r.id = k.rekening_id JOIN rekening_kas rs ON rs.id = k.rekening_sumber_id
       LEFT JOIN pengguna u ON u.id = k.pemegang_id LEFT JOIN unit un ON un.id = k.unit_id ORDER BY k.aktif DESC, k.nama`,
  );
  const hasil = [];
  for (const kk of rows) hasil.push({ ...kk, ...(await ringkas(undefined, kk)) });
  return ok(res, hasil);
});

const kasKecilSchema = z
  .object({
    rekening_id: zx.id('Rekening kas wajib dipilih'),
    nama: zx.str(120, 'Nama wajib diisi'),
    dana_tetap: zx.num(z.number().positive('Dana tetap harus > 0').max(9_999_999_999)),
    batas_transaksi: zx.num(z.number().min(0).max(9_999_999_999)).default(0),
    rekening_sumber_id: zx.id('Rekening sumber pengisian wajib dipilih'),
    pemegang_id: zx.optId(),
    unit_id: zx.optId(),
    aktif: zx.bool().default(true),
  })
  .strict();

async function validasiSetelan(b, kecualiId = 0) {
  if (b.rekening_id) {
    const rek = await queryOne('SELECT jenis, aktif FROM rekening_kas WHERE id = ?', [b.rekening_id]);
    if (!rek || !rek.aktif) throw NotFound('Rekening');
    if (rek.jenis !== 'KAS') throw BadRequest('Kas kecil harus rekening jenis KAS');
    const dipakai = await queryOne('SELECT nama FROM kas_kecil WHERE rekening_id = ? AND id <> ?', [b.rekening_id, kecualiId]);
    if (dipakai) throw Conflict(`Rekening sudah dipakai kas kecil "${dipakai.nama}"`);
    // Kas kasir (shift) bukan kas kecil: saldo & setorannya dikelola shift kasir.
  }
  if (b.rekening_id && b.rekening_sumber_id && b.rekening_id === b.rekening_sumber_id) throw BadRequest('Rekening sumber pengisian harus berbeda dari rekening kas kecil');
  if (b.batas_transaksi != null && b.dana_tetap != null && toSen(b.batas_transaksi) > toSen(b.dana_tetap)) throw BadRequest('Batas per bon tidak boleh melebihi dana tetap');
}

kasKecilRouter.post('/kas-kecil', requirePermission('kasbank.kelola', 'akuntansi.master'), validate({ body: kasKecilSchema }), async (req, res) => {
  const b = req.body;
  await validasiSetelan(b);
  const r = await query(
    'INSERT INTO kas_kecil (rekening_id, nama, dana_tetap, batas_transaksi, rekening_sumber_id, pemegang_id, unit_id, aktif) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [b.rekening_id, b.nama, b.dana_tetap, b.batas_transaksi ?? 0, b.rekening_sumber_id, b.pemegang_id ?? null, b.unit_id ?? null, b.aktif ? 1 : 0],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'kas_kecil', entitasId: r.insertId, data: b });
  return created(res, { id: r.insertId });
});

kasKecilRouter.patch('/kas-kecil/:id', requirePermission('kasbank.kelola', 'akuntansi.master'), validate({ body: partialUpdate(kasKecilSchema.omit({ rekening_id: true })) }), async (req, res) => {
  const id = paramId(req);
  const lama = await queryOne('SELECT * FROM kas_kecil WHERE id = ?', [id]);
  if (!lama) throw NotFound('Kas kecil');
  const b = { ...req.body };
  await validasiSetelan({ rekening_id: lama.rekening_id, rekening_sumber_id: b.rekening_sumber_id ?? lama.rekening_sumber_id, dana_tetap: b.dana_tetap ?? lama.dana_tetap, batas_transaksi: b.batas_transaksi ?? lama.batas_transaksi }, id);
  const kolom = ['nama', 'dana_tetap', 'batas_transaksi', 'rekening_sumber_id', 'pemegang_id', 'unit_id', 'aktif'].filter((k) => k in b);
  if (kolom.length) {
    await query(`UPDATE kas_kecil SET ${kolom.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kolom.map((k) => (k === 'aktif' ? (b[k] ? 1 : 0) : b[k] ?? null)), id]);
  }
  await audit(req, { aksi: 'UPDATE', entitas: 'kas_kecil', entitasId: id, data: b });
  return ok(res, { id });
});

kasKecilRouter.get('/kas-kecil/:id', requirePermission('kaskecil.lihat', 'kasbank.lihat', 'akuntansi.lihat'), async (req, res) => {
  const id = paramId(req);
  const kk = await queryOne(
    `SELECT k.*, r.akun_id, r.nama AS rekening_nama, r.kode AS rekening_kode, rs.nama AS sumber_nama, u.nama AS pemegang_nama, un.nama AS unit_nama
       FROM kas_kecil k JOIN rekening_kas r ON r.id = k.rekening_id JOIN rekening_kas rs ON rs.id = k.rekening_sumber_id
       LEFT JOIN pengguna u ON u.id = k.pemegang_id LEFT JOIN unit un ON un.id = k.unit_id WHERE k.id = ?`,
    [id],
  );
  if (!kk) throw NotFound('Kas kecil');
  Object.assign(kk, await ringkas(undefined, kk));
  kk.bon = await query(
    `SELECT t.id, t.no_bukti, t.tanggal, t.jumlah, t.keterangan, t.pihak, t.referensi, a.kode AS akun_kode, a.nama AS akun_nama, un.nama AS unit_nama, u.nama AS dibuat_nama
       FROM transaksi_kas t JOIN jurnal j ON j.id = t.jurnal_id LEFT JOIN akun a ON a.id = t.akun_lawan_id LEFT JOIN unit un ON un.id = t.unit_id
       LEFT JOIN pengguna u ON u.id = t.created_by
      WHERE t.kas_kecil_id = ? AND t.jenis = 'KELUAR' AND t.pengisian_id IS NULL AND j.status = 'POSTED' ORDER BY t.tanggal, t.id`,
    [id],
  );
  kk.pengisian = await query(
    `SELECT p.*, ua.nama AS diajukan_nama, ud.nama AS diputus_nama, t.no_bukti AS no_transfer
       FROM kas_kecil_pengisian p LEFT JOIN pengguna ua ON ua.id = p.diajukan_oleh LEFT JOIN pengguna ud ON ud.id = p.diputus_oleh
       LEFT JOIN transaksi_kas t ON t.id = p.transaksi_kas_id WHERE p.kas_kecil_id = ? ORDER BY p.id DESC LIMIT 50`,
    [id],
  );
  kk.opname = await query(
    `SELECT o.*, u.nama AS dibuat_nama, j.no_jurnal, j.status AS jurnal_status FROM kas_kecil_opname o LEFT JOIN pengguna u ON u.id = o.dibuat_oleh
       LEFT JOIN jurnal j ON j.id = o.jurnal_id WHERE o.kas_kecil_id = ? ORDER BY o.id DESC LIMIT 50`,
    [id],
  );
  return ok(res, kk);
});

// ---- Bon pengeluaran ---------------------------------------------------------------------------
const bonSchema = z
  .object({
    tanggal: zx.date(),
    akun_lawan_id: zx.id('Akun beban wajib dipilih'),
    unit_id: zx.optId(),
    jumlah: zx.num(z.number().positive('Jumlah harus > 0').max(9_999_999_999)),
    keterangan: zx.str(255, 'Keperluan wajib diisi'),
    pihak: zx.optStr(120),
    referensi: zx.optStr(60),
  })
  .strict();

kasKecilRouter.post('/kas-kecil/:id/keluar', requirePermission('kaskecil.kelola', 'kasbank.kelola'), validate({ body: bonSchema }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction(async (conn) => {
    const kk = await kunciKasKecil(conn, id);
    if (!kk.aktif) throw Conflict(`Kas kecil ${kk.nama} nonaktif`);
    await assertPeriodeBuka(conn, req.body.tanggal);
    const b = { ...req.body, jenis: 'KELUAR', rekening_id: kk.rekening_id, unit_id: req.body.unit_id ?? kk.unit_id ?? null };
    // Validasi batas & saldo lebih dulu agar pengajuan persetujuan pun tidak dibuat untuk bon yang mustahil.
    if (toSen(kk.batas_transaksi) > 0 && toSen(b.jumlah) > toSen(kk.batas_transaksi)) throw Conflict(`Bon kas kecil maksimal ${rupiah(toSen(kk.batas_transaksi))} per transaksi`);
    const saldo = await saldoAkunSen(conn, kk.akun_id);
    if (toSen(b.jumlah) > saldo) throw Conflict(`Saldo kas kecil tinggal ${rupiah(saldo)} — ajukan pengisian kembali dulu`);
    const p = await mintaPersetujuanBila(conn, {
      jenis: 'KAS_KELUAR',
      nominal: b.jumlah,
      ringkasan: `Bon kas kecil ${kk.nama}${b.pihak ? ` kepada ${b.pihak}` : ''} — ${b.keterangan}`,
      data: b,
      userId: req.user.id,
    });
    if (p) return p;
    return buatTransaksiKas(conn, b, req.user.id);
  });
  if (hasil.menunggu_persetujuan) {
    await audit(req, { aksi: 'CREATE', entitas: 'persetujuan_nilai', entitasId: hasil.pengajuan_id, data: { jenis: 'KAS_KELUAR', kas_kecil_id: id, ...req.body } });
    return res.status(202).json({ success: true, data: hasil });
  }
  await audit(req, { aksi: 'CREATE', entitas: 'transaksi_kas', entitasId: hasil.id, data: { kas_kecil_id: id, ...req.body } });
  return created(res, hasil);
});

// ---- Pengisian kembali ---------------------------------------------------------------------------
kasKecilRouter.post(
  '/kas-kecil/:id/pengisian',
  requirePermission('kaskecil.kelola', 'kasbank.kelola'),
  validate({ body: z.object({ tanggal: zx.date(), catatan: zx.optStr(255) }).strict() }),
  async (req, res) => {
    const id = paramId(req);
    const hasil = await transaction(async (conn) => {
      const kk = await kunciKasKecil(conn, id);
      if (!kk.aktif) throw Conflict(`Kas kecil ${kk.nama} nonaktif`);
      const ada = await queryOne("SELECT no_pengisian FROM kas_kecil_pengisian WHERE kas_kecil_id = ? AND status = 'DIAJUKAN' LIMIT 1", [id], conn);
      if (ada) throw Conflict(`Pengisian ${ada.no_pengisian} masih menunggu persetujuan`);
      const saldo = await saldoAkunSen(conn, kk.akun_id);
      const isi = toSen(kk.dana_tetap) - saldo;
      if (isi <= 0) throw Conflict(`Saldo kas kecil ${rupiah(saldo)} sudah ≥ dana tetap ${rupiah(toSen(kk.dana_tetap))} — tidak perlu diisi`);
      const bon = await query(`SELECT t.id, t.jumlah ${SQL_BON_TERBUKA} FOR UPDATE`, [id], conn);
      const total = bon.reduce((a, x) => a + toSen(x.jumlah), 0);
      const no = await nextDailyNo(conn, 'PKK', new Date(`${req.body.tanggal}T00:00:00`));
      const r = await query(
        `INSERT INTO kas_kecil_pengisian (no_pengisian, kas_kecil_id, tanggal, dana_tetap, saldo_buku, jumlah_bukti, total_bukti, jumlah_isi, catatan, diajukan_oleh)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [no, id, req.body.tanggal, kk.dana_tetap, fromSen(saldo), bon.length, fromSen(total), fromSen(isi), req.body.catatan ?? null, req.user.id],
        conn,
      );
      if (bon.length) await query('UPDATE transaksi_kas SET pengisian_id = ? WHERE id IN (?)', [r.insertId, bon.map((x) => x.id)], conn);
      return { id: r.insertId, no_pengisian: no, jumlah_bukti: bon.length, total_bukti: fromSen(total), jumlah_isi: fromSen(isi) };
    });
    await audit(req, { aksi: 'CREATE', entitas: 'kas_kecil_pengisian', entitasId: hasil.id, data: { kas_kecil_id: id, ...hasil } });
    return created(res, hasil);
  },
);

async function kunciPengisian(conn, id) {
  const p = await queryOne('SELECT * FROM kas_kecil_pengisian WHERE id = ? FOR UPDATE', [id], conn);
  if (!p) throw NotFound('Pengisian kas kecil');
  if (p.status !== 'DIAJUKAN') throw Conflict(`Pengisian ${p.no_pengisian} berstatus ${p.status}`);
  return p;
}

kasKecilRouter.get('/kas-kecil/pengisian/:id', requirePermission('kaskecil.lihat', 'kasbank.lihat', 'akuntansi.lihat'), async (req, res) => {
  const p = await queryOne(
    `SELECT p.*, k.nama AS kas_kecil_nama, r.nama AS rekening_nama, rs.nama AS sumber_nama, rs.nama_bank AS sumber_bank, rs.no_rekening AS sumber_no_rekening,
            ua.nama AS diajukan_nama, ud.nama AS diputus_nama, upm.nama AS pemegang_nama, t.no_bukti AS no_transfer, j.no_jurnal AS no_jurnal_transfer, j.status AS jurnal_transfer_status
       FROM kas_kecil_pengisian p JOIN kas_kecil k ON k.id = p.kas_kecil_id JOIN rekening_kas r ON r.id = k.rekening_id
       JOIN rekening_kas rs ON rs.id = k.rekening_sumber_id LEFT JOIN pengguna ua ON ua.id = p.diajukan_oleh
       LEFT JOIN pengguna ud ON ud.id = p.diputus_oleh LEFT JOIN pengguna upm ON upm.id = k.pemegang_id
       LEFT JOIN transaksi_kas t ON t.id = p.transaksi_kas_id LEFT JOIN jurnal j ON j.id = t.jurnal_id WHERE p.id = ?`,
    [paramId(req)],
  );
  if (!p) throw NotFound('Pengisian kas kecil');
  p.bon = await query(
    `SELECT t.id, t.no_bukti, t.tanggal, t.jumlah, t.keterangan, t.pihak, t.referensi, a.kode AS akun_kode, a.nama AS akun_nama, un.nama AS unit_nama, j.status AS jurnal_status
       FROM transaksi_kas t LEFT JOIN akun a ON a.id = t.akun_lawan_id LEFT JOIN unit un ON un.id = t.unit_id LEFT JOIN jurnal j ON j.id = t.jurnal_id
      WHERE t.pengisian_id = ? ORDER BY t.tanggal, t.id`,
    [p.id],
  );
  // Rekap per akun beban (lampiran SPJ kas kecil).
  const perAkun = new Map();
  for (const b of p.bon.filter((x) => x.jurnal_status === 'POSTED')) {
    const k = `${b.akun_kode} ${b.akun_nama}`;
    perAkun.set(k, (perAkun.get(k) ?? 0) + toSen(b.jumlah));
  }
  p.per_akun = [...perAkun.entries()].map(([akun, s]) => ({ akun, jumlah: fromSen(s) }));
  return ok(res, p);
});

kasKecilRouter.post(
  '/kas-kecil/pengisian/:id/setujui',
  requirePermission('kasbank.kelola'),
  validate({ body: z.object({ tanggal: zx.optDate(), catatan: zx.optStr(255) }).strict() }),
  async (req, res) => {
    const id = paramId(req);
    const hasil = await transaction(async (conn) => {
      const p = await kunciPengisian(conn, id);
      if (Number(p.diajukan_oleh) === Number(req.user.id)) throw Forbidden('Pengisian kembali harus disetujui pengguna lain (bukan pengaju)');
      const kk = await kunciKasKecil(conn, p.kas_kecil_id);
      const tanggal = req.body.tanggal ?? formatDate();
      await assertPeriodeBuka(conn, tanggal);
      // Bon yang jurnalnya dibatalkan setelah diajukan → dilepas (tidak ikut diganti).
      await query(
        `UPDATE transaksi_kas t JOIN jurnal j ON j.id = t.jurnal_id SET t.pengisian_id = NULL WHERE t.pengisian_id = ? AND j.status <> 'POSTED'`,
        [id],
        conn,
      );
      const bon = await queryOne('SELECT COUNT(*) AS n, COALESCE(SUM(jumlah), 0) AS total FROM transaksi_kas WHERE pengisian_id = ?', [id], conn);
      const saldo = await saldoAkunSen(conn, kk.akun_id);
      const isi = toSen(kk.dana_tetap) - saldo;
      if (isi <= 0) throw Conflict(`Saldo kas kecil ${rupiah(saldo)} sudah ≥ dana tetap — tolak pengajuan ini`);
      const trf = await buatTransaksiKas(
        conn,
        {
          jenis: 'TRANSFER',
          tanggal,
          rekening_id: kk.rekening_sumber_id,
          rekening_tujuan_id: kk.rekening_id,
          jumlah: fromSen(isi),
          keterangan: `Pengisian kembali kas kecil ${kk.nama} — ${p.no_pengisian} (${bon.n} bon)`.slice(0, 255),
          referensi: p.no_pengisian,
          kas_kecil_id: kk.id,
        },
        req.user.id,
      );
      await query(
        `UPDATE kas_kecil_pengisian SET status = 'DISETUJUI', tanggal = ?, saldo_buku = ?, jumlah_bukti = ?, total_bukti = ?, jumlah_isi = ?,
                catatan_review = ?, diputus_oleh = ?, diputus_at = NOW(), transaksi_kas_id = ? WHERE id = ?`,
        [tanggal, fromSen(saldo), bon.n, bon.total, fromSen(isi), req.body.catatan ?? null, req.user.id, trf.id, id],
        conn,
      );
      return { id, status: 'DISETUJUI', jumlah_isi: fromSen(isi), no_transfer: trf.no_bukti, transaksi_kas_id: trf.id, jurnal: trf.jurnal };
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'kas_kecil_pengisian', entitasId: id, data: { status: 'DISETUJUI', ...req.body } });
    return ok(res, hasil);
  },
);

for (const [aksi, status] of [['tolak', 'DITOLAK'], ['batal', 'BATAL']]) {
  kasKecilRouter.post(
    `/kas-kecil/pengisian/:id/${aksi}`,
    requirePermission(aksi === 'tolak' ? 'kasbank.kelola' : 'kaskecil.kelola', 'kasbank.kelola'),
    validate({ body: z.object({ catatan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict() }),
    async (req, res) => {
      const id = paramId(req);
      await transaction(async (conn) => {
        const p = await kunciPengisian(conn, id);
        const pengaju = Number(p.diajukan_oleh) === Number(req.user.id);
        if (aksi === 'tolak' && pengaju) throw Forbidden('Pengaju tidak dapat menolak pengajuannya sendiri — gunakan Batalkan');
        if (aksi === 'batal' && !pengaju && !hasPermission(req.user.izin, 'kasbank.kelola')) throw Forbidden('Hanya pengaju yang dapat membatalkan');
        await query('UPDATE transaksi_kas SET pengisian_id = NULL WHERE pengisian_id = ?', [id], conn);
        await query('UPDATE kas_kecil_pengisian SET status = ?, catatan_review = ?, diputus_oleh = ?, diputus_at = NOW() WHERE id = ?', [status, req.body.catatan, req.user.id, id], conn);
      });
      await audit(req, { aksi: 'UPDATE', entitas: 'kas_kecil_pengisian', entitasId: id, data: { status, ...req.body } });
      return ok(res, { id, status });
    },
  );
}

// ---- Opname kas kecil ---------------------------------------------------------------------------
const opnameSchema = z
  .object({
    tanggal: zx.date(),
    fisik: zx.num(z.number().min(0).max(9_999_999_999)),
    pecahan: z.record(z.string().regex(/^\d+$/), z.number().int().min(0).max(1_000_000)).nullable().optional(),
    catatan: zx.optStr(255),
  })
  .strict();

kasKecilRouter.post('/kas-kecil/:id/opname', requirePermission('kaskecil.kelola', 'kasbank.kelola'), validate({ body: opnameSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  if (b.pecahan) {
    const dariPecahan = Object.entries(b.pecahan).reduce((a, [nom, n]) => a + Number(nom) * 100 * n, 0);
    if (dariPecahan !== toSen(b.fisik)) throw BadRequest(`Jumlah per pecahan ${rupiah(dariPecahan)} ≠ total fisik ${rupiah(toSen(b.fisik))}`);
  }
  const hasil = await transaction(async (conn) => {
    const kk = await kunciKasKecil(conn, id);
    const saldo = await saldoAkunSen(conn, kk.akun_id, b.tanggal);
    const selisih = toSen(b.fisik) - saldo;
    const no = await nextDailyNo(conn, 'OKK', new Date(`${b.tanggal}T00:00:00`));
    const r = await query(
      'INSERT INTO kas_kecil_opname (no_opname, kas_kecil_id, tanggal, saldo_buku, fisik, pecahan, catatan, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [no, id, b.tanggal, fromSen(saldo), b.fisik, b.pecahan ? JSON.stringify(b.pecahan) : null, b.catatan ?? null, req.user.id],
      conn,
    );
    let jurnal = null;
    if (selisih !== 0) {
      await assertPeriodeBuka(conn, b.tanggal);
      const nilai = fromSen(Math.abs(selisih));
      const lines =
        selisih < 0
          ? [dr(await resolveAkun(conn, ['KAS.SELISIH_KURANG']), nilai), cr(kk.akun_id, nilai)]
          : [dr(kk.akun_id, nilai), cr(await resolveAkun(conn, ['KAS.SELISIH_LEBIH']), nilai)];
      // DIAJUKAN: selisih kas wajib ditinjau (dibebankan / ditagih ke pemegang) di Persetujuan Jurnal.
      jurnal = await createJurnal(conn, {
        tanggal: b.tanggal,
        jenis: 'PENYESUAIAN',
        sumber: 'OPNAME_KAS_KECIL',
        refTipe: 'kas_kecil_opname',
        refId: r.insertId,
        keterangan: `Selisih ${selisih < 0 ? 'kurang' : 'lebih'} opname kas kecil ${kk.nama} — ${no}${b.catatan ? `: ${b.catatan}` : ''}`.slice(0, 255),
        lines,
        status: 'DIAJUKAN',
        userId: req.user.id,
      });
      await query('UPDATE kas_kecil_opname SET jurnal_id = ? WHERE id = ?', [jurnal.id, r.insertId], conn);
    }
    return { id: r.insertId, no_opname: no, saldo_buku: fromSen(saldo), fisik: Number(b.fisik), selisih: fromSen(selisih), jurnal };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'kas_kecil_opname', entitasId: hasil.id, data: { kas_kecil_id: id, ...b } });
  return created(res, hasil);
});

