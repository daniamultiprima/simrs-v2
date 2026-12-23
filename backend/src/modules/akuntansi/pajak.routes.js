/**
 * PAJAK & e-BUPOT CORETAX (N2-08) — /api/v1/akuntansi/pajak
 *
 *   GET   /pajak/pengaturan                     NPWP/NITKU pemotong, objek & DPP PPh 21 bukan pegawai
 *   PUT   /pajak/pengaturan                     (pajak.kelola)
 *   GET   /pajak/objek?jenis=&bukti=            master kode objek pajak
 *   POST  /pajak/objek   PATCH /pajak/objek/:kode   (pajak.kelola)
 *   GET   /pajak/lawan?q=&jenis=&aktif=         lawan transaksi (dokter mitra, vendor)
 *   GET   /pajak/lawan/:id
 *   POST  /pajak/lawan   PATCH /pajak/lawan/:id (pajak.kelola / hutang.kelola)
 *   GET   /pajak/bukti-potong?jenis=&tahun=&bulan=&status=&sumber=&q=&ref_tipe=&ref_id=
 *   POST  /pajak/bukti-potong                   bukti potong manual (tanpa jurnal — jurnal dicatat terpisah)
 *   PATCH /pajak/bukti-potong/:id/djp           { no_bupot_djp } nomor dari Coretax setelah diunggah
 *   POST  /pajak/bukti-potong/:id/batal         { alasan } (hanya sumber MANUAL)
 *   GET   /pajak/rekap?tahun=&bulan=            rekap per masa (BPMP, BP21, BPPU) + peringatan
 *   GET   /pajak/pratinjau/:jenis?tahun=&bulan= baris yang akan diekspor (BPMP/BP21/BPPU/BPA1)
 *   GET   /pajak/ekspor/:jenis?tahun=&bulan=&format=xml|xlsx   berkas impor Coretax
 * Izin: pajak.lihat (baca) · pajak.kelola (ubah, ekspor — berisi NIK/NPWP).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { xlsxBuffer } from '../../core/spreadsheet.js';
import { formatDate } from '../../utils/date.js';
import { KOLOM_EXCEL, hitungPotongan, normalisasiNitku, normalisasiTin, xmlBp21, xmlBpa1, xmlBpmp, xmlBppu } from './pajak.calc.js';
import * as svc from './pajak.service.js';

export const pajakRouter = Router();

const LIHAT = requirePermission('pajak.lihat', 'pajak.kelola');
const KELOLA = requirePermission('pajak.kelola');

// ---- Pengaturan ---------------------------------------------------------------
pajakRouter.get('/pajak/pengaturan', requirePermission('pajak.lihat', 'pajak.kelola', 'jaspel.kelola', 'hutang.kelola'), async (_req, res) => {
  const p = await svc.getPengaturanPajak();
  const tin = normalisasiTin(p.npwp_pemotong);
  return ok(res, { ...p, lengkap: Boolean(tin && normalisasiNitku(p.nitku_pemotong, tin)) });
});

const pengaturanSchema = z.object({
  // Standar NPWP (PMK 112/2022): 15 digit lama → "0"+15; 16 digit non-0 = NIK (struktur dicek) → 16 digit.
  npwp_pemotong: zs.npwp({ wajib: true, pesanWajib: 'NPWP pemotong wajib diisi' }),
  // NITKU boleh ditulis berpemisah ("0012 3456 …"); kosong = NPWP + 000000.
  nitku_pemotong: z.preprocess(
    (v) => (v === null || v === undefined ? '' : typeof v === 'string' ? v.replace(/[\s.\-]/g, '') : v),
    z.string().regex(/^(\d{22})?$/, 'NITKU 22 digit (kosongkan = NPWP + 000000)'),
  ),
  nama_pemotong: zx.str(150, 'Nama pemotong wajib diisi'),
  pph21_bp_kode: z.string().trim().regex(/^21-\d{3}-\d{2}$/, 'Kode objek PPh 21, mis. 21-100-07'),
  pph21_bp_deemed: zx.num(z.number().gt(0, 'Harus > 0').max(100, 'Maksimal 100')),
}).strict().superRefine((b, ctx) => {
  if (b.nitku_pemotong && b.npwp_pemotong && !normalisasiNitku(b.nitku_pemotong, b.npwp_pemotong)) {
    ctx.addIssue({ code: 'custom', path: ['nitku_pemotong'], message: `NITKU harus diawali NPWP 16 digit pemotong (${b.npwp_pemotong})` });
  }
});

pajakRouter.put('/pajak/pengaturan', KELOLA, validate({ body: pengaturanSchema }), async (req, res) => {
  const b = req.body;
  const objek = await svc.getObjek(undefined, b.pph21_bp_kode, { jenis: 'PPH21', bukti: 'BP21' }).catch((err) => {
    throw new AppError(422, 'VALIDATION_ERROR', err.message, { pph21_bp_kode: err.message });
  });
  if (objek.metode !== 'PS17') throw new AppError(422, 'VALIDATION_ERROR', 'Objek dokter mitra harus bermetode tarif Pasal 17 (bukan pegawai)', { pph21_bp_kode: 'Pilih objek BP21 bermetode Pasal 17' });
  const tin = normalisasiTin(b.npwp_pemotong);
  const data = { ...b, npwp_pemotong: tin, nitku_pemotong: b.nitku_pemotong || `${tin}000000` };
  await query(
    "INSERT INTO akuntansi_pengaturan (kunci, nilai, updated_by) VALUES ('pajak', ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)",
    [JSON.stringify(data), req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'akuntansi_pengaturan', entitasId: 'pajak', data });
  return ok(res, { ...data, lengkap: true });
});

// ---- Objek pajak --------------------------------------------------------------
pajakRouter.get('/pajak/objek', requirePermission('pajak.lihat', 'pajak.kelola', 'hutang.kelola', 'jaspel.kelola'), async (req, res) => {
  const where = ['1=1'];
  const params = [];
  if (['PPH21', 'PPH23'].includes(String(req.query.jenis))) {
    where.push('jenis = ?');
    params.push(String(req.query.jenis));
  }
  if (['BPMP', 'BP21', 'BPPU', 'BPA1'].includes(String(req.query.bukti))) {
    where.push('bukti = ?');
    params.push(String(req.query.bukti));
  }
  if (req.query.aktif !== 'semua') where.push('aktif = 1');
  const rows = await query(`SELECT * FROM pajak_objek WHERE ${where.join(' AND ')} ORDER BY kode`, params);
  return ok(res, rows.map((o) => ({ ...o, tarif: o.tarif == null ? null : Number(o.tarif), deemed: Number(o.deemed), value: o.kode, label: `${o.kode} — ${o.nama}` })));
});

const objekSchema = z.object({
  kode: z.string().trim().regex(/^\d{2}-\d{3}-\d{2}$/, 'Format kode: 24-104-36'),
  nama: zx.str(255),
  jenis: z.enum(['PPH21', 'PPH23']),
  bukti: z.enum(['BP21', 'BPPU']),
  metode: z.enum(['TARIF', 'PS17']),
  tarif: zx.optNum(z.number().min(0).max(100)),
  deemed: zx.num(z.number().gt(0, 'Harus > 0').max(100)).default(100),
  aktif: zx.bool().default(true),
}).strict();

function cekObjek(o) {
  if (o.metode === 'TARIF' && (o.tarif == null || o.tarif === undefined)) throw new AppError(422, 'VALIDATION_ERROR', 'Tarif wajib diisi untuk metode tarif tetap', { tarif: 'Wajib diisi' });
  if (o.jenis === 'PPH23' && o.bukti !== 'BPPU') throw new AppError(422, 'VALIDATION_ERROR', 'Objek PPh 23 dilaporkan dengan BPPU', { bukti: 'PPh 23 → BPPU' });
  if (o.jenis === 'PPH21' && o.bukti !== 'BP21') throw new AppError(422, 'VALIDATION_ERROR', 'Objek PPh 21 bukan pegawai dilaporkan dengan BP21', { bukti: 'PPh 21 → BP21' });
  if (o.metode === 'PS17' && o.jenis !== 'PPH21') throw new AppError(422, 'VALIDATION_ERROR', 'Metode Pasal 17 hanya untuk PPh 21', { metode: 'Hanya PPh 21' });
}

pajakRouter.post('/pajak/objek', KELOLA, validate({ body: objekSchema }), async (req, res) => {
  const b = req.body;
  cekObjek(b);
  if (await queryOne('SELECT kode FROM pajak_objek WHERE kode = ?', [b.kode])) throw new AppError(409, 'DUPLICATE', `Kode ${b.kode} sudah ada`, { kode: 'Sudah ada' });
  await query('INSERT INTO pajak_objek (kode, nama, jenis, bukti, metode, tarif, deemed, aktif) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    b.kode, b.nama, b.jenis, b.bukti, b.metode, b.metode === 'PS17' ? null : b.tarif, b.deemed, b.aktif ? 1 : 0,
  ]);
  await audit(req, { aksi: 'CREATE', entitas: 'pajak_objek', entitasId: b.kode, data: b });
  return created(res, await queryOne('SELECT * FROM pajak_objek WHERE kode = ?', [b.kode]));
});

pajakRouter.patch('/pajak/objek/:kode', KELOLA, validate({ body: partialUpdate(objekSchema.omit({ kode: true })) }), async (req, res) => {
  const kode = String(req.params.kode);
  const lama = await queryOne('SELECT * FROM pajak_objek WHERE kode = ?', [kode]);
  if (!lama) throw NotFound('Objek pajak');
  if (['BPMP', 'BPA1'].includes(lama.bukti)) throw Conflict('Objek pegawai tetap (BPMP/BPA1) dihitung dari slip gaji dan tidak dapat diubah di sini');
  const baru = { ...lama, tarif: lama.tarif == null ? null : Number(lama.tarif), deemed: Number(lama.deemed), ...Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)) };
  cekObjek(baru);
  await query('UPDATE pajak_objek SET nama = ?, jenis = ?, bukti = ?, metode = ?, tarif = ?, deemed = ?, aktif = ? WHERE kode = ?', [
    baru.nama, baru.jenis, baru.bukti, baru.metode, baru.metode === 'PS17' ? null : baru.tarif, baru.deemed, baru.aktif ? 1 : 0, kode,
  ]);
  await audit(req, { aksi: 'UPDATE', entitas: 'pajak_objek', entitasId: kode, data: req.body });
  return ok(res, await queryOne('SELECT * FROM pajak_objek WHERE kode = ?', [kode]));
});

// ---- Lawan transaksi ------------------------------------------------------------
const LAWAN_LIHAT = requirePermission('pajak.lihat', 'pajak.kelola', 'hutang.kelola', 'jaspel.kelola');
const LAWAN_UBAH = requirePermission('pajak.kelola', 'hutang.kelola');

pajakRouter.get('/pajak/lawan', LAWAN_LIHAT, async (req, res) => {
  const rows = await svc.daftarLawan(req.query);
  return ok(res, rows.map((l) => ({ ...l, value: l.id, label: `${l.nama}${l.npwp ? ` · ${l.npwp}` : ' · (NPWP belum ada)'}` })));
});

pajakRouter.get('/pajak/lawan/:id', LAWAN_LIHAT, async (req, res) => ok(res, await svc.getLawan(paramId(req))));

const lawanSchema = z.object({
  jenis: z.enum(['ORANG_PRIBADI', 'BADAN'], { error: 'Pilih jenis wajib pajak' }),
  nama: zx.str(150, 'Nama wajib diisi'),
  npwp: zs.npwp(), // → 16 digit standar; NITKU dicek terhadap NPWP di svc.normalisasiLawan
  nitku: zx.optStr(30),
  ptkp: z.preprocess((v) => (v === '' ? null : v), z.enum(['TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3']).nullable().optional()),
  alamat: zx.optStr(255),
  email: z.preprocess((v) => (v === '' ? null : v), z.string().trim().email('Email tidak valid').max(150).nullable().optional()),
  nakes_id: zx.optId(),
  pemasok_id: zx.optId(),
  catatan: zx.optStr(255),
  aktif: zx.bool().default(true),
}).strict();

const KOLOM_LAWAN = ['jenis', 'nama', 'npwp', 'nitku', 'ptkp', 'alamat', 'email', 'nakes_id', 'pemasok_id', 'catatan', 'aktif'];

pajakRouter.post('/pajak/lawan', LAWAN_UBAH, validate({ body: lawanSchema }), async (req, res) => {
  const b = await svc.normalisasiLawan(req.body);
  if (b.jenis === 'BADAN' && b.ptkp) throw new AppError(422, 'VALIDATION_ERROR', 'PTKP hanya untuk orang pribadi', { ptkp: 'Kosongkan untuk badan' });
  const r = await query(`INSERT INTO pajak_lawan (${KOLOM_LAWAN.join(', ')}, created_by) VALUES (${KOLOM_LAWAN.map(() => '?').join(', ')}, ?)`, [
    ...KOLOM_LAWAN.map((k) => (k === 'aktif' ? (b.aktif ? 1 : 0) : (b[k] ?? null))), req.user.id,
  ]);
  await audit(req, { aksi: 'CREATE', entitas: 'pajak_lawan', entitasId: r.insertId, data: b });
  return created(res, await svc.getLawan(r.insertId));
});

pajakRouter.patch('/pajak/lawan/:id', LAWAN_UBAH, validate({ body: partialUpdate(lawanSchema) }), async (req, res) => {
  const id = paramId(req);
  const lama = await svc.getLawan(id);
  const b = await svc.normalisasiLawan(Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)), undefined, id);
  const jenis = b.jenis ?? lama.jenis;
  if (jenis === 'BADAN' && (b.ptkp ?? lama.ptkp)) throw new AppError(422, 'VALIDATION_ERROR', 'PTKP hanya untuk orang pribadi', { ptkp: 'Kosongkan untuk badan' });
  const e = Object.entries(b).filter(([k]) => KOLOM_LAWAN.includes(k)).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (!e.length) throw BadRequest('Tidak ada perubahan');
  await query(`UPDATE pajak_lawan SET ${e.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...e.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'pajak_lawan', entitasId: id, data: b });
  return ok(res, await svc.getLawan(id));
});

// ---- Bukti potong ----------------------------------------------------------------
pajakRouter.get('/pajak/bukti-potong', requirePermission('pajak.lihat', 'pajak.kelola', 'hutang.lihat'), async (req, res) => {
  // Petugas utang (tanpa izin pajak) hanya boleh melihat bukti potong milik satu utang (detail utang),
  // bukan seluruh daftar (berisi NIK/NPWP dokter mitra & vendor lain).
  const izinPajak = req.user.izin.includes('*') || req.user.izin.includes('pajak.lihat') || req.user.izin.includes('pajak.kelola');
  if (!izinPajak && !(req.query.ref_tipe === 'hutang' && /^\d+$/.test(String(req.query.ref_id ?? '')))) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses untuk tindakan ini');
  const { rows, meta } = await svc.daftarBuktiPotong(req.query);
  return ok(res, rows, meta);
});

const DOK = ['TaxInvoice', 'CommercialInvoice', 'Contract', 'PaymentProof', 'StatementLetter', 'Announcement', 'Other'];
const manualSchema = z.object({
  jenis: z.enum(['BP21', 'BPPU']),
  lawan_id: zx.id('Lawan transaksi wajib dipilih'),
  kode_objek: z.string().trim().regex(/^\d{2}-\d{3}-\d{2}$/, 'Pilih kode objek pajak'),
  bruto: zx.num(z.number().positive('Harus > 0').max(999_999_999_999)),
  dpp: zx.optNum(z.number().positive('Harus > 0').max(999_999_999_999)),
  dokumen_jenis: z.enum(DOK).default('CommercialInvoice'),
  dokumen_no: zx.str(60, 'Nomor dokumen dasar wajib diisi'),
  dokumen_tanggal: zx.date(),
  tanggal_potong: zx.date(),
}).strict();

pajakRouter.post('/pajak/bukti-potong', KELOLA, validate({ body: manualSchema }), async (req, res) => {
  const b = req.body;
  if (b.tanggal_potong < b.dokumen_tanggal) throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal pemotongan tidak boleh sebelum tanggal dokumen', { tanggal_potong: 'Tidak boleh sebelum tanggal dokumen' });
  const hasil = await transaction(async (conn) => {
    const objek = await svc.getObjek(conn, b.kode_objek, { bukti: b.jenis });
    const lawan = await svc.getLawan(b.lawan_id, conn);
    if (!lawan.aktif) throw Conflict('Lawan transaksi tidak aktif');
    let h;
    try {
      h = hitungPotongan(objek, b.bruto, { dpp: b.jenis === 'BPPU' ? b.dpp : null });
    } catch (err) {
      throw new AppError(422, 'VALIDATION_ERROR', err.message, { dpp: err.message });
    }
    return svc.buatBuktiPotong(conn, {
      jenis: b.jenis, lawan, objek, ...h, dokumenJenis: b.dokumen_jenis, dokumenNo: b.dokumen_no, dokumenTanggal: b.dokumen_tanggal,
      tanggalPotong: b.tanggal_potong, sumber: 'MANUAL', userId: req.user.id,
    });
  });
  await audit(req, { aksi: 'CREATE', entitas: 'bukti_potong', entitasId: hasil.id, data: b });
  return created(res, await queryOne('SELECT * FROM bukti_potong WHERE id = ?', [hasil.id]));
});

pajakRouter.patch('/pajak/bukti-potong/:id/djp', KELOLA, validate({ body: z.object({ no_bupot_djp: zx.optStr(40) }).strict() }), async (req, res) => {
  const id = paramId(req);
  const r = await query("UPDATE bukti_potong SET no_bupot_djp = ?, dilaporkan_at = IF(? IS NULL, NULL, COALESCE(dilaporkan_at, NOW())) WHERE id = ? AND status = 'AKTIF'", [
    req.body.no_bupot_djp ?? null, req.body.no_bupot_djp ?? null, id,
  ]);
  if (!r.affectedRows) throw NotFound('Bukti potong aktif');
  await audit(req, { aksi: 'UPDATE', entitas: 'bukti_potong', entitasId: id, data: req.body });
  return ok(res, await queryOne('SELECT * FROM bukti_potong WHERE id = ?', [id]));
});

pajakRouter.post('/pajak/bukti-potong/:id/batal', KELOLA, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict() }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const bp = await queryOne('SELECT * FROM bukti_potong WHERE id = ? FOR UPDATE', [id], conn);
    if (!bp) throw NotFound('Bukti potong');
    if (bp.status !== 'AKTIF') throw Conflict('Bukti potong sudah dibatalkan');
    if (bp.sumber !== 'MANUAL') {
      throw Conflict(bp.sumber === 'HUTANG' ? 'Bukti potong ini dibuat dari utang usaha — batalkan utangnya (Akuntansi → Utang Usaha)' : 'Bukti potong ini dibuat dari penyaluran jasa dokter mitra — batalkan penyalurannya di menu Jasa Pelayanan');
    }
    await svc.batalkanBuktiPotong(conn, id, req.body.alasan);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'bukti_potong', entitasId: id, data: req.body });
  return ok(res, { id, status: 'BATAL' });
});

// ---- Rekap & ekspor --------------------------------------------------------------
function masa(q, { perluBulan = true } = {}) {
  const tahun = Number(q.tahun);
  const bulan = Number(q.bulan);
  if (!Number.isInteger(tahun) || tahun < 2020 || tahun > 2100) throw BadRequest('Tahun pajak tidak valid');
  if (perluBulan && (!Number.isInteger(bulan) || bulan < 1 || bulan > 12)) throw BadRequest('Masa (bulan) tidak valid');
  return { tahun, bulan: perluBulan ? bulan : null };
}

pajakRouter.get('/pajak/rekap', LIHAT, async (req, res) => {
  const m = masa(req.query);
  return ok(res, await svc.rekapMasa(m.tahun, m.bulan));
});

const JENIS_EKSPOR = { BPMP: { data: (m) => svc.dataBpmp(m.tahun, m.bulan), xml: xmlBpmp }, BP21: { data: (m) => svc.dataBupot('BP21', m.tahun, m.bulan), xml: xmlBp21 }, BPPU: { data: (m) => svc.dataBupot('BPPU', m.tahun, m.bulan), xml: xmlBppu }, BPA1: { data: (m) => svc.dataBpa1(m.tahun), xml: xmlBpa1 } };

function jenisEkspor(req) {
  const jenis = String(req.params.jenis ?? '').toUpperCase();
  if (!Object.hasOwn(JENIS_EKSPOR, jenis)) throw NotFound('Jenis bukti potong');
  return { jenis, m: masa(req.query, { perluBulan: jenis !== 'BPA1' }) };
}

pajakRouter.get('/pajak/pratinjau/:jenis', LIHAT, async (req, res) => {
  const { jenis, m } = jenisEkspor(req);
  const d = await JENIS_EKSPOR[jenis].data(m);
  return ok(res, { jenis, ...m, rows: d.rows, masalah: d.masalah, belum: d.belum ?? [] });
});

pajakRouter.get('/pajak/ekspor/:jenis', KELOLA, async (req, res) => {
  const { jenis, m } = jenisEkspor(req);
  const format = String(req.query.format ?? 'xml').toLowerCase();
  if (!['xml', 'xlsx'].includes(format)) throw BadRequest('Format harus xml atau xlsx');
  const p = await svc.pemotong();
  const d = await JENIS_EKSPOR[jenis].data(m);
  if (!d.rows.length) throw new AppError(404, 'NOT_FOUND', `Tidak ada data ${jenis} untuk ${m.bulan ? `masa ${String(m.bulan).padStart(2, '0')}/` : 'tahun '}${m.tahun}`);
  if (d.masalah.length) throw new AppError(422, 'DATA_BELUM_LENGKAP', `Data belum lengkap untuk diimpor ke Coretax: ${d.masalah.slice(0, 10).join('; ')}${d.masalah.length > 10 ? ` (+${d.masalah.length - 10} lagi)` : ''}`);
  const nama = `${jenis}-${m.tahun}${m.bulan ? String(m.bulan).padStart(2, '0') : ''}-${formatDate().replace(/-/g, '')}`;
  await audit(req, { aksi: 'PRINT', entitas: 'bukti_potong', entitasId: jenis, data: { ekspor: format, ...m, baris: d.rows.length } });
  res.setHeader('Cache-Control', 'no-store');
  if (format === 'xml') {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nama}.xml"`);
    return res.send(JENIS_EKSPOR[jenis].xml(p, d.rows));
  }
  const kolom = KOLOM_EXCEL[jenis];
  const buf = await xlsxBuffer(
    {
      sheetName: jenis,
      title: `${jenis} — ${m.bulan ? `Masa ${String(m.bulan).padStart(2, '0')}/${m.tahun}` : `Tahun ${m.tahun}`}`,
      subtitle: [`NPWP Pemotong: ${p.tin} · ID TKU: ${p.nitku}`, 'Kolom bertanda (info) tidak ada di converter DJP — hapus sebelum menyalin ke converter.'],
      columns: kolom.map(([header, , f]) => ({ header, width: Math.max(12, Math.min(40, header.length + 4)), format: f ?? 'text' })),
      autoFilter: false,
    },
    d.rows.map((r) => kolom.map(([, fn]) => fn(r, p))),
  );
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nama}.xlsx"`);
  return res.send(buf);
});
