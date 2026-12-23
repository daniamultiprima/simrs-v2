/**
 * REGISTRI IMPLAN & RECALL ALAT KESEHATAN — /api/v1/registri-implan   (N2-38, migrasi 722–723)
 *
 *   GET /           ?pindai=&gtin=&lot=&serial=&produsen=&q=&dari=&sampai=&page=&limit=
 *                   daftar implan terpasang + pasien penerima (untuk penarikan produk / korektif keamanan)
 *   GET /ekspor     ?format=xlsx|csv&<filter yang sama>   unduh daftar penerima
 *
 * `pindai` = hasil pindai barcode GS1/UDI (mis. label pada surat recall pabrikan): GTIN, lot & seri
 * diambil otomatis sebagai filter.
 *
 * Privasi & keamanan (UU 27/2022 PDP, aturan akses RM):
 *  - Izin khusus implan.lihat / implan.ekspor (Komite Mutu, Kepala Farmasi, Manajemen, Admin RS).
 *  - No. HP & alamat disamarkan bagi pengguna tanpa akses.lihat_lengkap (core/mask.js).
 *  - Pasien rahasia (VIP) disamarkan bagi pengguna tanpa akses.rahasia: baris tetap tampil
 *    (jumlah pasien terdampak harus utuh) dengan nama "PASIEN RAHASIA" & No. RM tersamar →
 *    hubungi pemegang akses rahasia untuk menindaklanjuti.
 *  - Setiap pencarian (READ) & ekspor (EKSPOR) dicatat di jejak audit beserta filter & jumlah baris.
 *  - Operasi BATAL tidak ikut; implan yang dihapus (soft delete) tidak ikut.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { ValidationError } from '../../core/errors.js';
import { maskPribadi } from '../../core/mask.js';
import { csvLine, xlsxBuffer } from '../../core/spreadsheet.js';
import { normalGtin, uraiGs1, pesanGalatGs1, MAKS_PANJANG_GS1 } from '../../core/gs1.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { formatDateTime } from '../../utils/date.js';

export const MAKS_EKSPOR = 20_000;

const kosong = (v) => (v === '' ? undefined : v);
const teks = (maks) => z.preprocess(kosong, z.string().trim().max(maks, `Maksimal ${maks} karakter`).optional());
const tanggal = z.preprocess(kosong, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD').optional());

const filterSchema = z
  .object({
    pindai: z.preprocess(kosong, z.string().max(MAKS_PANJANG_GS1).optional()),
    gtin: teks(20),
    lot: teks(20),
    serial: teks(20),
    produsen: teks(150),
    q: teks(100),
    dari: tanggal,
    sampai: tanggal,
    page: z.preprocess(kosong, z.coerce.number().int().min(1).default(1)),
    limit: z.preprocess(kosong, z.coerce.number().int().min(1).max(100).default(20)),
    format: z.enum(['xlsx', 'csv']).default('xlsx'),
  })
  .refine((f) => !f.dari || !f.sampai || f.sampai >= f.dari, { message: 'Tanggal akhir sebelum tanggal awal', path: ['sampai'] });

/**
 * Normalkan filter: urai `pindai` (GS1) & GTIN. Lempar 422 bila tidak valid. Fungsi diuji.
 * @returns {{ gtin?:string, lot?:string, serial?:string, produsen?:string, q?:string, dari?:string, sampai?:string }}
 */
export function normalFilter(f) {
  const out = { lot: f.lot, serial: f.serial, produsen: f.produsen, q: f.q, dari: f.dari, sampai: f.sampai, gtin: undefined };
  if (f.gtin) {
    out.gtin = normalGtin(f.gtin) ?? undefined;
    if (!out.gtin) throw ValidationError({ gtin: 'GTIN tidak valid (8/12/13/14 digit dengan digit cek benar)' });
  }
  if (f.pindai) {
    const h = uraiGs1(f.pindai);
    if (!h.gs1 || !h.gtin) throw ValidationError({ pindai: h.gs1 ? (pesanGalatGs1(h) ?? 'Barcode tidak memuat GTIN') : 'Bukan barcode GS1/UDI' });
    out.gtin = h.gtin;
    if (h.batch) out.lot = h.batch;
    if (h.serial) out.serial = h.serial;
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && v !== ''));
}

function bangunWhere(f) {
  const where = ['oi.deleted_at IS NULL', "j.status <> 'BATAL'"];
  const params = [];
  const tambah = (sql, ...p) => {
    where.push(sql);
    params.push(...p);
  };
  const like = (s) => `%${String(s).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  if (f.gtin) tambah('oi.gtin = ?', f.gtin);
  if (f.lot) tambah('oi.lot = ?', f.lot);
  if (f.serial) tambah('oi.serial = ?', f.serial);
  if (f.produsen) tambah('oi.produsen LIKE ?', like(f.produsen));
  if (f.q) tambah('(oi.nama LIKE ? OR oi.produsen LIKE ? OR p.no_rm = ? OR p.nama LIKE ?)', like(f.q), like(f.q), f.q, like(f.q));
  if (f.dari) tambah('j.tanggal_operasi >= ?', f.dari);
  if (f.sampai) tambah('j.tanggal_operasi <= ?', f.sampai);
  return { sql: `WHERE ${where.join(' AND ')}`, params };
}

const FROM = `
  FROM operasi_implan oi
  JOIN jadwal_operasi j ON j.id = oi.jadwal_id
  JOIN kunjungan k ON k.id = oi.kunjungan_id
  JOIN pasien p ON p.id = oi.pasien_id
  JOIN unit r ON r.id = j.ruang_ok
  JOIN nakes op ON op.id = j.dokter_operator_id`;

const KOLOM = `oi.id, oi.jadwal_id, oi.nama, oi.gtin, oi.lot, oi.serial, oi.kedaluwarsa, oi.tgl_produksi, oi.produsen, oi.jumlah, oi.lokasi, oi.sisi,
  oi.sumber, oi.kedaluwarsa_saat_pasang, oi.created_at, j.kodebooking, j.tanggal_operasi, j.jenis_tindakan, j.status AS operasi_status,
  r.nama AS ruang_nama, ${NAMA_NAKES_SQL('op')} AS operator_nama, k.no_registrasi,
  p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.no_hp, p.alamat, p.is_meninggal, p.is_rahasia`;

/** Samarkan data pribadi sesuai izin pengguna (fungsi murni, diuji). */
export function samarkanBaris(rows, user) {
  const bolehRahasia = hasPermission(user?.izin, 'akses.rahasia');
  return maskPribadi(rows, user).map(({ is_rahasia: rahasia, ...r }) => {
    if (!Number(rahasia) || bolehRahasia) return { ...r, rahasia: Boolean(Number(rahasia)) };
    return { ...r, pasien_nama: 'PASIEN RAHASIA', no_rm: r.no_rm ? `${String(r.no_rm).slice(0, 2)}******` : null, tanggal_lahir: null, no_hp: null, alamat: null, no_registrasi: null, rahasia: true };
  });
}

const router = Router();
router.use(requireAuth);

router.get('/', requirePermission('implan.lihat', 'implan.ekspor'), validate({ query: filterSchema }), async (req, res) => {
  const q = req.validQuery;
  const f = normalFilter(q);
  const w = bangunWhere(f);
  const [rows, rekap] = await Promise.all([
    query(`SELECT ${KOLOM} ${FROM} ${w.sql} ORDER BY j.tanggal_operasi DESC, oi.id DESC LIMIT ? OFFSET ?`, [...w.params, q.limit, (q.page - 1) * q.limit]),
    queryOne(`SELECT COUNT(*) AS implan, COUNT(DISTINCT oi.pasien_id) AS pasien, COALESCE(SUM(oi.kedaluwarsa_saat_pasang), 0) AS kedaluwarsa_saat_pasang ${FROM} ${w.sql}`, w.params),
  ]);
  const total = Number(rekap.implan);
  await audit(req, { aksi: 'READ', entitas: 'operasi_implan', data: { registri: f, baris: total, pasien: Number(rekap.pasien) } });
  ok(res, samarkanBaris(rows, req.user), {
    page: q.page,
    limit: q.limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / q.limit)),
    filter: f,
    ringkasan: { implan: total, pasien: Number(rekap.pasien), kedaluwarsa_saat_pasang: Number(rekap.kedaluwarsa_saat_pasang) },
  });
});

const SISI = { KANAN: 'Kanan', KIRI: 'Kiri', BILATERAL: 'Bilateral', TIDAK_BERLAKU: 'Tidak berlaku' };

router.get('/ekspor', requirePermission('implan.ekspor'), validate({ query: filterSchema }), async (req, res) => {
  const q = req.validQuery;
  const f = normalFilter(q);
  const w = bangunWhere(f);
  const rows = samarkanBaris(await query(`SELECT ${KOLOM} ${FROM} ${w.sql} ORDER BY j.tanggal_operasi DESC, oi.id DESC LIMIT ?`, [...w.params, MAKS_EKSPOR + 1]), req.user);
  if (rows.length > MAKS_EKSPOR) throw ValidationError({ dari: `Hasil lebih dari ${MAKS_EKSPOR.toLocaleString('id-ID')} baris — persempit filter (GTIN/lot/periode)` });
  await audit(req, { aksi: 'EKSPOR', entitas: 'operasi_implan', data: { registri: f, format: q.format, baris: rows.length } });

  const columns = [
    { header: 'No', width: 6, format: 'number' }, { header: 'Tanggal operasi', format: 'date' }, { header: 'Kode booking', width: 18 }, { header: 'No. RM', width: 12 },
    { header: 'Nama pasien', width: 28 }, { header: 'JK', width: 5 }, { header: 'Tanggal lahir', format: 'date' }, { header: 'No. HP', width: 16 }, { header: 'Alamat', width: 36 },
    { header: 'Meninggal', width: 10 }, { header: 'Implan', width: 36 }, { header: 'GTIN', width: 16 }, { header: 'Lot', width: 16 }, { header: 'Seri', width: 16 },
    { header: 'Kedaluwarsa', format: 'date' }, { header: 'Produsen', width: 24 }, { header: 'Jumlah', format: 'number' }, { header: 'Lokasi', width: 20 }, { header: 'Sisi', width: 12 },
    { header: 'Tindakan', width: 30 }, { header: 'Operator', width: 26 }, { header: 'Ruang', width: 18 }, { header: 'Catatan', width: 30 },
  ];
  const data = rows.map((r, i) => [
    i + 1, r.tanggal_operasi, r.kodebooking, r.no_rm, r.pasien_nama, r.jenis_kelamin, r.tanggal_lahir, r.no_hp, r.alamat, Number(r.is_meninggal) ? 'Ya' : 'Tidak',
    r.nama, r.gtin, r.lot, r.serial, r.kedaluwarsa, r.produsen, Number(r.jumlah), r.lokasi, SISI[r.sisi] ?? null, r.jenis_tindakan, r.operator_nama, r.ruang_nama,
    [Number(r.kedaluwarsa_saat_pasang) ? 'Kedaluwarsa saat dipasang' : null, r.sumber === 'MIGRASI_TEKS' ? 'Data teks lama (tanpa GTIN/lot terstruktur)' : null, r.rahasia ? 'Pasien rahasia — hubungi pemegang akses rahasia' : null].filter(Boolean).join('; ') || null,
  ]);
  const rs = await getSetting('rumah_sakit').catch(() => null);
  const keterangan = [
    f.gtin && `GTIN ${f.gtin}`, f.lot && `lot ${f.lot}`, f.serial && `seri ${f.serial}`, f.produsen && `produsen "${f.produsen}"`, f.q && `cari "${f.q}"`,
    (f.dari || f.sampai) && `operasi ${f.dari ?? '…'} s.d. ${f.sampai ?? '…'}`,
  ].filter(Boolean).join(' · ');
  const subtitle = [
    [rs?.nama, rs?.kode_rs && `Kode RS ${rs.kode_rs}`].filter(Boolean).join(' · ') || null,
    keterangan ? `Filter: ${keterangan}` : 'Filter: semua implan',
    `${rows.length} implan · ${new Set(rows.map((r) => r.pasien_id)).size} pasien · dibuat ${formatDateTime()} oleh ${req.user.nama ?? req.user.username} — DOKUMEN RAHASIA (data pribadi pasien)`,
  ].filter(Boolean);
  const nama = `registri-implan-${formatDateTime().slice(0, 10)}.${q.format}`;
  res.setHeader('Content-Disposition', `attachment; filename="${nama}"; filename*=UTF-8''${encodeURIComponent(nama)}`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (q.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    const baris = ['Registri Implan — Daftar Pasien Penerima', ...subtitle].map((t) => csvLine([t], ';'));
    baris.push(csvLine(columns.map((c) => c.header), ';'));
    for (const r of data) baris.push(csvLine(r, ';'));
    return res.send(`﻿${baris.join('')}`);
  }
  const buf = await xlsxBuffer({ sheetName: 'Registri implan', title: 'REGISTRI IMPLAN — DAFTAR PASIEN PENERIMA', subtitle, columns }, data);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(buf);
});

export default { prefix: '/registri-implan', router };
