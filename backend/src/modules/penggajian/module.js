/**
 * MODUL PENGGAJIAN — /api/v1/penggajian
 *
 *   /penggajian/periode/*            proses gaji bulanan (periode.js)
 *   GET  /penggajian/slip/:id        rincian slip (petugas gaji, atau pegawai pemilik slip yang sudah disetujui)
 *   GET  /penggajian/a1?tahun=       ringkasan tahunan per pegawai (dasar bukti potong 1721-A1)
 *   GET  /penggajian/parameter       parameter iuran & pajak, PTKP
 *   PUT  /penggajian/parameter/:kunci   { nilai }
 *   PUT  /penggajian/ptkp/:status       { nilai }
 *   GET  /penggajian/ter?kategori=A  tabel TER
 *   /penggajian/komponen/*           master komponen gaji (CRUD generik)
 *   GET|PUT /penggajian/komponen-pegawai/:pegawaiId   nominal komponen tetap per pegawai
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx } from '../../core/crud.js';
import { Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { periodeRouter } from './periode.js';
import { invalidateParam } from './param.js';
import { pph21MasaTerakhir } from './kalkulasi.js';

const router = Router();
router.use(requireAuth);
router.use('/periode', periodeRouter);

// ---- Slip ----------------------------------------------------------------------
router.get('/slip/:id', async (req, res) => {
  const id = paramId(req);
  const slip = await queryOne(
    `SELECT s.*, g.tahun, g.bulan, g.status AS periode_status, DATE_FORMAT(g.tanggal_bayar, '%Y-%m-%d') AS tanggal_bayar, p.pengguna_id, p.npwp, p.nik
       FROM gaji_slip s JOIN gaji_periode g ON g.id = s.periode_id JOIN sdm_pegawai p ON p.id = s.pegawai_id WHERE s.id = ?`,
    [id],
  );
  if (!slip) throw NotFound('Slip gaji');
  const petugas = hasPermission(req.user.izin, 'gaji.lihat') || hasPermission(req.user.izin, 'gaji.proses');
  if (!petugas) {
    if (slip.pengguna_id !== req.user.id || !['DISETUJUI', 'DIKUNCI'].includes(slip.periode_status)) throw Forbidden('Slip gaji ini bukan milik Anda');
  }
  const items = await query('SELECT id, komponen_kode, nama, jenis, nominal, is_manual, keterangan FROM gaji_slip_item WHERE slip_id = ? ORDER BY jenis DESC, is_manual, id', [id]);
  const { pengguna_id, ...rest } = slip;
  void pengguna_id;
  return ok(res, { ...rest, items });
});

// ---- Ringkasan tahunan (1721-A1) -------------------------------------------------
router.get('/a1', requirePermission('gaji.lihat', 'gaji.proses'), async (req, res) => {
  const tahun = Number(req.query.tahun) || new Date().getFullYear();
  const params = [tahun];
  let w = '';
  if (req.query.pegawai_id) {
    w = ' AND s.pegawai_id = ?';
    params.push(Number(req.query.pegawai_id));
  }
  const rows = await query(
    `SELECT s.pegawai_id, MAX(s.nama) AS nama, MAX(s.nip) AS nip, MAX(p.nik) AS nik, MAX(p.npwp) AS npwp, MAX(s.ptkp) AS ptkp,
            MIN(g.bulan) AS masa_awal, MAX(g.bulan) AS masa_akhir, COUNT(*) AS jumlah_bulan,
            SUM(s.bruto_pajak) AS bruto, SUM(s.jht_pegawai + s.jp_pegawai) AS iuran_pensiun, SUM(s.pph21) AS pph21_dipotong
       FROM gaji_slip s JOIN gaji_periode g ON g.id = s.periode_id JOIN sdm_pegawai p ON p.id = s.pegawai_id
      WHERE g.tahun = ? AND g.status IN ('DISETUJUI','DIKUNCI')${w}
      GROUP BY s.pegawai_id ORDER BY nama`,
    params,
  );
  const ptkp = new Map((await query('SELECT * FROM gaji_ptkp')).map((r) => [r.status, Number(r.nilai)]));
  const param = Object.fromEntries((await query('SELECT kunci, nilai FROM gaji_parameter')).map((r) => [r.kunci, Number(r.nilai)]));
  return ok(
    res,
    rows.map((r) => {
      const h = pph21MasaTerakhir({
        brutoSetahun: Number(r.bruto),
        iuranPensiunSetahun: Number(r.iuran_pensiun),
        jumlahBulan: Number(r.jumlah_bulan),
        ptkp: ptkp.get(r.ptkp) ?? 0,
        pphSudahDipotong: 0,
        biayaJabatanPersen: param.BIAYA_JABATAN_PERSEN,
        biayaJabatanMaksBulan: param.BIAYA_JABATAN_MAKS_BULAN,
      });
      return {
        ...r,
        bruto: Number(r.bruto),
        iuran_pensiun: Number(r.iuran_pensiun),
        pph21_dipotong: Number(r.pph21_dipotong),
        biaya_jabatan: h.biayaJabatan,
        neto: h.neto,
        ptkp_nilai: ptkp.get(r.ptkp) ?? 0,
        pkp: h.pkp,
        pph21_terutang: h.pphSetahun,
        selisih: h.pphSetahun - Number(r.pph21_dipotong),
      };
    }),
  );
});

// ---- Parameter ---------------------------------------------------------------------
router.get('/parameter', requirePermission('gaji.lihat', 'gaji.proses'), async (_req, res) => {
  const [param, ptkp, ter] = await Promise.all([
    query('SELECT kunci, nilai, keterangan, updated_at FROM gaji_parameter ORDER BY kunci'),
    query('SELECT * FROM gaji_ptkp ORDER BY kategori_ter, status'),
    query('SELECT kategori, COUNT(*) AS baris FROM gaji_ter GROUP BY kategori'),
  ]);
  return ok(res, { parameter: param.map((p) => ({ ...p, nilai: Number(p.nilai) })), ptkp: ptkp.map((p) => ({ ...p, nilai: Number(p.nilai) })), ter });
});

/**
 * Nilai parameter wajib angka. z.coerce.number() mengubah null/"" menjadi 0 — isian tidak valid
 * dari UI (NaN → null di JSON) sebelumnya tersimpan sebagai 0 tanpa galat (mis. maks biaya
 * jabatan PPh 21 menjadi Rp 0 → PPh seluruh pegawai salah hitung).
 */
const nilaiWajib = () => zx.num(z.number().min(0, 'Tidak boleh negatif').max(1_000_000_000), 'Nilai harus angka');

router.put('/parameter/:kunci', requirePermission('gaji.proses'), validate({ body: z.object({ nilai: nilaiWajib() }) }), async (req, res) => {
  const r = await query('UPDATE gaji_parameter SET nilai = ? WHERE kunci = ?', [req.body.nilai, req.params.kunci]);
  if (!r.affectedRows) throw NotFound('Parameter');
  invalidateParam();
  await audit(req, { aksi: 'UPDATE', entitas: 'gaji_parameter', entitasId: req.params.kunci, data: req.body });
  return ok(res, { kunci: req.params.kunci, nilai: req.body.nilai });
});

router.put('/ptkp/:status', requirePermission('gaji.proses'), validate({ body: z.object({ nilai: nilaiWajib() }) }), async (req, res) => {
  const r = await query('UPDATE gaji_ptkp SET nilai = ? WHERE status = ?', [req.body.nilai, req.params.status]);
  if (!r.affectedRows) throw NotFound('Status PTKP');
  await audit(req, { aksi: 'UPDATE', entitas: 'gaji_ptkp', entitasId: req.params.status, data: req.body });
  return ok(res, { status: req.params.status, nilai: req.body.nilai });
});

router.get('/ter', requirePermission('gaji.lihat', 'gaji.proses'), async (req, res) => {
  const k = ['A', 'B', 'C'].includes(String(req.query.kategori)) ? String(req.query.kategori) : 'A';
  const rows = await query('SELECT batas_bawah, batas_atas, tarif_persen FROM gaji_ter WHERE kategori = ? ORDER BY batas_bawah', [k]);
  return ok(res, rows.map((r) => ({ batas_bawah: Number(r.batas_bawah), batas_atas: r.batas_atas == null ? null : Number(r.batas_atas), tarif_persen: Number(r.tarif_persen) })));
});

// ---- Komponen gaji ---------------------------------------------------------------
router.use(
  '/komponen',
  createCrudRouter({
    table: 'gaji_komponen',
    label: 'Komponen gaji',
    softDelete: false,
    permission: 'gaji.proses',
    lihat: ['gaji.lihat'],
    schema: z.object({
      kode: zx.str(30).transform((s) => s.toUpperCase().replace(/[^A-Z0-9_]/g, '_')),
      nama: zx.str(100),
      jenis: z.enum(['PENDAPATAN', 'POTONGAN']),
      sifat: z.enum(['TETAP', 'TIDAK_TETAP']).default('TETAP'),
      kena_pajak: zx.bool().default(true),
      dasar_bpjs: zx.bool().default(false),
      urutan: zx.numOr(0, z.number().int()),
      aktif: zx.bool().default(true),
    }),
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.urutan ASC',
    filters: { jenis: 't.jenis', aktif: 't.aktif', is_sistem: 't.is_sistem' },
  }),
);

router.get('/komponen-pegawai/:pegawaiId', requirePermission('gaji.lihat', 'gaji.proses'), async (req, res) => {
  const pid = paramId(req, 'pegawaiId');
  // Pendapatan dulu, lalu potongan. (Sebelumnya ORDER BY jenis DESC: 'POTONGAN' > 'PENDAPATAN'
  // sehingga potongan tampil paling atas & mudah tertukar saat mengisi gaji pokok.)
  const rows = await query(
    `SELECT k.id AS komponen_id, k.kode, k.nama, k.jenis, k.sifat, k.dasar_bpjs, k.kena_pajak, gkp.nominal
       FROM gaji_komponen k LEFT JOIN gaji_komponen_pegawai gkp ON gkp.komponen_id = k.id AND gkp.pegawai_id = ?
      WHERE k.aktif = 1 AND k.is_sistem = 0 ORDER BY k.jenis = 'POTONGAN', k.urutan`,
    [pid],
  );
  return ok(res, rows.map((r) => ({ ...r, nominal: r.nominal == null ? null : Number(r.nominal) })));
});

router.put(
  '/komponen-pegawai/:pegawaiId',
  requirePermission('gaji.proses'),
  validate({ body: z.object({ komponen: z.array(z.object({ komponen_id: zx.id(), nominal: zx.optNum(z.number().min(0).max(9_999_999_999)) /* kosong/0 = hapus nilai khusus */ })).max(100) }) }),
  async (req, res) => {
    const pid = paramId(req, 'pegawaiId');
    const peg = await queryOne('SELECT id, grade_id FROM sdm_pegawai WHERE id = ? AND deleted_at IS NULL', [pid]);
    if (!peg) throw NotFound('Pegawai');
    await transaction(async (conn) => {
      for (const k of req.body.komponen) {
        if (k.nominal == null || k.nominal === 0) await query('DELETE FROM gaji_komponen_pegawai WHERE pegawai_id = ? AND komponen_id = ?', [pid, k.komponen_id], conn);
        else
          await query(
            'INSERT INTO gaji_komponen_pegawai (pegawai_id, komponen_id, nominal) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE nominal = VALUES(nominal)',
            [pid, k.komponen_id, Math.round(k.nominal)],
            conn,
          );
      }
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'gaji_komponen_pegawai', entitasId: pid, data: { jumlah: req.body.komponen.length } });
    return ok(res, { pegawai_id: pid });
  },
);

export default { prefix: '/penggajian', router };
