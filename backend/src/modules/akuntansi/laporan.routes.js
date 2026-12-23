/**
 * LAPORAN KEUANGAN & DASBOR.
 *
 *   GET /akuntansi/ringkasan                         dasbor keuangan
 *   GET /akuntansi/laporan/neraca-saldo?dari&sampai
 *   GET /akuntansi/laporan/buku-besar?akun_id&dari&sampai
 *   GET /akuntansi/laporan/posisi-keuangan?per&banding
 *   GET /akuntansi/laporan/laba-rugi?dari&sampai&format=sifat|fungsi&banding_dari&banding_sampai
 *   GET /akuntansi/laporan/perubahan-ekuitas?dari&sampai
 *   GET /akuntansi/laporan/arus-kas?dari&sampai
 *   GET /akuntansi/laporan/pendapatan?dari&sampai&per=unit|penjamin
 *   GET /akuntansi/laporan/laba-rugi-unit?dari&sampai&alokasi=1     matriks laba rugi per unit (+ alokasi overhead)
 *   GET /akuntansi/laporan/paket-tahunan/:tahun      paket laporan tahunan (Permenkes 6/2026 Ps. 73)
 *   PUT /akuntansi/laporan/paket-tahunan/:tahun      simpan data auditor (KAP, opini, tanggal)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { formatDate } from '../../utils/date.js';
import { EFEKTIF } from './jurnal.service.js';
import { tanggalRange, tanggalSah } from './jurnal.routes.js';
import { toSen, fromSen } from './money.js';
import * as L from './laporan.service.js';
import { denganCacheJurnal } from './cache-saldo.js';
import { penutupTahun } from './periode.js';

export const laporanRouter = Router();
const LIHAT = ['akuntansi.laporan', 'akuntansi.lihat'];
const isDate = (s) => tanggalSah(String(s ?? ''));
/** Tanggal opsional: kosong → null; diisi tapi bukan tanggal kalender (abc, 2026-02-31) → 422 per kolom. */
const tanggalOpsional = (q, ...kunci) => {
  const salah = {};
  for (const k of kunci) if (q[k] != null && q[k] !== '' && !isDate(q[k])) salah[k] = 'Tanggal tidak valid';
  if (Object.keys(salah).length) throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal tidak valid', salah);
};

laporanRouter.get('/laporan/neraca-saldo', requirePermission(...LIHAT), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.query);
  return ok(res, await L.neracaSaldo(dari, sampai));
});

laporanRouter.get('/laporan/buku-besar', requirePermission(...LIHAT, 'akuntansi.jurnal'), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.query);
  const akunId = Number(req.query.akun_id);
  if (!akunId) throw BadRequest('Pilih akun');
  const r = await L.bukuBesar(akunId, dari, sampai);
  if (!r) throw NotFound('Akun');
  return ok(res, r);
});

laporanRouter.get('/laporan/posisi-keuangan', requirePermission(...LIHAT), async (req, res) => {
  tanggalOpsional(req.query, 'per', 'banding');
  const per = isDate(req.query.per) ? String(req.query.per) : formatDate();
  const banding = isDate(req.query.banding) ? String(req.query.banding) : `${Number(per.slice(0, 4)) - 1}-12-31`;
  const [kini, lalu] = await Promise.all([L.posisiKeuangan(per), L.posisiKeuangan(banding)]);
  return ok(res, { kini, banding: lalu });
});

laporanRouter.get('/laporan/laba-rugi', requirePermission(...LIHAT), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.query);
  tanggalOpsional(req.query, 'banding_dari', 'banding_sampai');
  const format = req.query.format === 'fungsi' ? 'fungsi' : 'sifat';
  const unitId = req.query.unit_id ? Number(req.query.unit_id) : null;
  if (unitId !== null && !(Number.isInteger(unitId) && unitId > 0)) throw BadRequest('unit_id tidak valid');
  const kini = await L.labaRugi(dari, sampai, format, unitId);
  let banding = null;
  if (isDate(req.query.banding_dari) && isDate(req.query.banding_sampai)) banding = await L.labaRugi(String(req.query.banding_dari), String(req.query.banding_sampai), format, unitId);
  return ok(res, { kini, banding });
});

laporanRouter.get('/laporan/perubahan-ekuitas', requirePermission(...LIHAT), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.query);
  return ok(res, await L.perubahanEkuitas(dari, sampai));
});

laporanRouter.get('/laporan/arus-kas', requirePermission(...LIHAT), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.query);
  return ok(res, await L.arusKas(dari, sampai));
});

laporanRouter.get('/laporan/laba-rugi-unit', requirePermission(...LIHAT), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.query);
  const hasil = await L.labaRugiPerUnit(dari, sampai, { alokasi: req.query.alokasi === '1' || req.query.alokasi === 'true' });
  return ok(res, hasil);
});

laporanRouter.get('/laporan/pendapatan', requirePermission(...LIHAT), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.query);
  return ok(res, await L.pendapatanPer(dari, sampai, req.query.per === 'penjamin' ? 'penjamin' : 'unit'));
});

// ---- Paket laporan tahunan --------------------------------------------------------
const auditorSchema = z.object({
  nama_kap: zx.optStr(150),
  akuntan_publik: zx.optStr(150),
  no_laporan_audit: zx.optStr(80),
  tanggal_laporan_audit: zx.optDate(),
  opini: z.enum(['WTP', 'WTP_PARAGRAF', 'WDP', 'TW', 'TMP', 'BELUM_DIAUDIT']).default('BELUM_DIAUDIT'),
  catatan: zx.optStr(1000),
});

laporanRouter.get('/laporan/paket-tahunan/:tahun', requirePermission(...LIHAT), async (req, res) => {
  const tahun = Number(req.params.tahun);
  if (!Number.isInteger(tahun) || tahun < 2000 || tahun > 2100) throw BadRequest('Tahun tidak valid');
  const dari = `${tahun}-01-01`;
  const sampai = `${tahun}-12-31`;
  const [posisi, posisiLalu, lr, lrLalu, pe, ak, auditor, penutup] = await Promise.all([
    L.posisiKeuangan(sampai),
    L.posisiKeuangan(`${tahun - 1}-12-31`),
    L.labaRugi(dari, sampai, 'fungsi'),
    L.labaRugi(`${tahun - 1}-01-01`, `${tahun - 1}-12-31`, 'fungsi'),
    L.perubahanEkuitas(dari, sampai),
    L.arusKas(dari, sampai),
    queryOne('SELECT nilai FROM akuntansi_pengaturan WHERE kunci = ?', [`audit_${tahun}`]),
    penutupTahun(tahun),
  ]);
  return ok(res, { tahun, posisi, posisi_lalu: posisiLalu, laba_rugi: lr, laba_rugi_lalu: lrLalu, perubahan_ekuitas: pe, arus_kas: ak, auditor: auditor?.nilai ?? { opini: 'BELUM_DIAUDIT' }, sudah_tutup_buku: Boolean(penutup) });
});

laporanRouter.put('/laporan/paket-tahunan/:tahun', requirePermission('akuntansi.tutup_buku', 'akuntansi.master'), validate({ body: auditorSchema }), async (req, res) => {
  const tahun = Number(req.params.tahun);
  if (!Number.isInteger(tahun)) throw BadRequest('Tahun tidak valid');
  await query(
    'INSERT INTO akuntansi_pengaturan (kunci, nilai, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)',
    [`audit_${tahun}`, JSON.stringify(req.body), req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'audit_tahunan', entitasId: tahun, data: req.body });
  return ok(res, req.body);
});

// ---- Dasbor ringkasan -------------------------------------------------------------
laporanRouter.get('/ringkasan', requirePermission('akuntansi.lihat', 'akuntansi.laporan', 'piutang.lihat', 'hutang.lihat', 'kasbank.lihat'), async (req, res) => {
  const hariIni = formatDate();
  const awalBulan = `${hariIni.slice(0, 7)}-01`;
  const enamBulan = (() => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - 5);
    return formatDate(d);
  })();
  const [kas, piutang, piutangKlaim, hutang, tren, pending, gagal] = await Promise.all([
    // PERFORMA: saldo tiap rekening = net seluruh jurnal efektif akunnya → diambil dari agregat
    // per akun yang di-cache (cache-saldo.js), bukan subquery seluruh riwayat per rekening.
    Promise.all([query('SELECT r.id, r.nama, r.jenis, r.akun_id FROM rekening_kas r WHERE r.aktif = 1 ORDER BY r.jenis, r.kode'), L.mutasiAkun()]).then(([rek, m]) =>
      rek.map(({ akun_id: akunId, ...r }) => {
        const x = m.get(akunId);
        return { ...r, saldo: fromSen(x ? x.d - x.k : 0) };
      }),
    ),
    query("SELECT porsi, COUNT(*) AS jumlah, COALESCE(SUM(sisa),0) AS sisa FROM piutang WHERE status = 'TERBUKA' GROUP BY porsi"),
    query("SELECT COALESCE(status_klaim, 'BELUM_DIAJUKAN') AS status_klaim, COUNT(*) AS jumlah, COALESCE(SUM(sisa),0) AS sisa FROM piutang p JOIN penjamin pj ON pj.id = p.penjamin_id WHERE p.status = 'TERBUKA' AND pj.jenis = 'BPJS' GROUP BY 1"),
    queryOne(
      `SELECT COALESCE(SUM(sisa),0) AS sisa, COALESCE(SUM(IF(jatuh_tempo < CURDATE(), sisa, 0)),0) AS lewat,
              COALESCE(SUM(IF(jatuh_tempo BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY), sisa, 0)),0) AS tujuh_hari
         FROM hutang WHERE status = 'TERBUKA'`,
    ),
    denganCacheJurnal(`ringkasan-tren:${enamBulan}:${hariIni}`, () => query(
      `SELECT DATE_FORMAT(j.tanggal, '%Y-%m') AS bulan,
              SUM(IF(a.tipe = 'PENDAPATAN', d.kredit - d.debit, 0)) AS pendapatan,
              SUM(IF(a.tipe = 'BEBAN', d.debit - d.kredit, 0)) AS beban
         FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id JOIN akun a ON a.id = d.akun_id
        WHERE j.status IN ${EFEKTIF} AND j.jenis <> 'PENUTUP' AND a.tipe IN ('PENDAPATAN','BEBAN') AND j.tanggal BETWEEN ? AND ?
        GROUP BY 1 ORDER BY 1`,
      [enamBulan, hariIni],
    )),
    queryOne("SELECT SUM(status = 'DIAJUKAN') AS diajukan, SUM(status = 'DRAFT') AS draft FROM jurnal WHERE sumber = 'MANUAL' AND status IN ('DRAFT','DIAJUKAN')"),
    queryOne('SELECT COUNT(*) AS n FROM akuntansi_posting_gagal WHERE selesai = 0'),
  ]);
  const bulanIni = tren.find((t) => t.bulan === hariIni.slice(0, 7)) ?? { pendapatan: 0, beban: 0 };
  // KEAMANAN (least privilege): endpoint ini terbuka bagi pemegang izin SEBAGIAN (mis. kasir
  // dengan piutang.lihat). Sebelumnya semua bagian ikut terkirim → kasir melihat saldo kas,
  // utang & laba rugi RS. Kini tiap bagian hanya untuk izinnya; sisanya null.
  const izin = (k) => hasPermission(req.user.izin, k);
  const penuh = izin('akuntansi.lihat') || izin('akuntansi.laporan');
  const akses = { kas: penuh || izin('kasbank.lihat'), piutang: penuh || izin('piutang.lihat'), hutang: penuh || izin('hutang.lihat'), kinerja: penuh };
  return ok(res, {
    akses,
    per: hariIni,
    awal_bulan: awalBulan,
    kas: akses.kas ? kas.map((k) => ({ ...k, saldo: Number(k.saldo) })) : null,
    total_kas: akses.kas ? fromSen(kas.reduce((a, k) => a + toSen(k.saldo), 0)) : null,
    piutang: akses.piutang ? piutang.map((p) => ({ ...p, sisa: Number(p.sisa) })) : null,
    piutang_bpjs: akses.piutang ? piutangKlaim.map((p) => ({ ...p, sisa: Number(p.sisa) })) : null,
    hutang: akses.hutang ? { sisa: Number(hutang.sisa), lewat: Number(hutang.lewat), tujuh_hari: Number(hutang.tujuh_hari) } : null,
    bulan_ini: akses.kinerja ? { pendapatan: Number(bulanIni.pendapatan), beban: Number(bulanIni.beban), laba: fromSen(toSen(bulanIni.pendapatan) - toSen(bulanIni.beban)) } : null,
    tren: akses.kinerja ? tren.map((t) => ({ bulan: t.bulan, pendapatan: Number(t.pendapatan), beban: Number(t.beban), laba: fromSen(toSen(t.pendapatan) - toSen(t.beban)) })) : null,
    jurnal_menunggu: penuh ? Number(pending?.diajukan ?? 0) : 0,
    jurnal_draft: penuh ? Number(pending?.draft ?? 0) : 0,
    posting_gagal: penuh ? gagal.n : 0,
  });
});
