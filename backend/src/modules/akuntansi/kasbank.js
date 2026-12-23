/**
 * KAS & BANK — rekening, transaksi kas, rekonsiliasi bank.
 *
 *   GET   /akuntansi/rekening                 daftar rekening + saldo buku
 *   POST  /akuntansi/rekening                 tambah rekening (terhubung ke akun kas/bank)
 *   PATCH /akuntansi/rekening/:id
 *   GET   /akuntansi/kas                      transaksi kas (filter rekening, tanggal)
 *   POST  /akuntansi/kas                      kas masuk / keluar / transfer antar rekening
 *   GET   /akuntansi/kas/:id                  detail untuk bukti kas (BKM/BKK/TRF)
 *   POST  /akuntansi/rekonsiliasi/impor       impor mutasi rekening koran (CSV)
 *   GET   /akuntansi/rekonsiliasi             data rekonsiliasi (mutasi bank vs buku)
 *   POST  /akuntansi/rekonsiliasi/otomatis    cocokkan otomatis (nominal sama, tanggal ±3 hari)
 *   POST  /akuntansi/rekonsiliasi/cocokkan    cocokkan manual { mutasi_id, jurnal_detail_id }
 *   DELETE /akuntansi/rekonsiliasi/:mutasiId  lepas pencocokan
 */
import { formatDate } from '../../utils/date.js';
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { nextDailyNo } from '../../core/numbering.js';
import { EFEKTIF, assertPeriodeBuka, createJurnal, cr, dr } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { tanggalRange } from './jurnal.routes.js';
import { periksaAnggaran } from '../anggaran/anggaran.service.js';
import { mintaPersetujuanBila } from '../persetujuan/persetujuan.core.js';

export const kasRouter = Router();

// ---- Rekening ---------------------------------------------------------------
kasRouter.get('/rekening', requirePermission('kasbank.lihat', 'akuntansi.lihat', 'piutang.kelola', 'hutang.kelola'), async (req, res) => {
  const per = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.per)) ? String(req.query.per) : formatDate();
  const rows = await query(
    `SELECT r.*, a.kode AS akun_kode, a.nama AS akun_nama,
            (SELECT COALESCE(SUM(d.debit) - SUM(d.kredit), 0) FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
              WHERE d.akun_id = r.akun_id AND j.status IN ${EFEKTIF} AND j.tanggal <= ?) AS saldo
       FROM rekening_kas r JOIN akun a ON a.id = r.akun_id ORDER BY r.jenis, r.kode`,
    [per],
  );
  return ok(res, rows.map((r) => ({ ...r, value: r.id, label: `${r.nama}${r.no_rekening ? ` (${r.no_rekening})` : ''}` })));
});

const rekeningSchema = z.object({
  kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,20}$/, 'Huruf besar, angka, strip'),
  nama: zx.str(120),
  jenis: z.enum(['KAS', 'BANK']),
  nama_bank: zx.optStr(80),
  no_rekening: zx.optStr(40),
  akun_id: zx.id('Akun kas/bank wajib dipilih'),
  aktif: zx.bool().default(true),
});

async function assertAkunKas(akunId) {
  const a = await queryOne('SELECT tipe, arus_kas, is_header FROM akun WHERE id = ?', [akunId]);
  if (!a || a.tipe !== 'ASET' || a.arus_kas !== 'KAS' || a.is_header) throw BadRequest('Akun harus akun rinci kelompok Kas & Setara Kas');
}

/**
 * Kode & akun rekening unik (satu akun kas/bank = satu rekening). Sebelumnya bentrok hanya
 * tertangkap sebagai ER_DUP_ENTRY → pesan umum "Data sudah ada (duplikat)" tanpa field.
 */
async function assertRekeningUnik({ kode, akun_id: akunId }, kecualiId = 0) {
  if (kode) {
    const r = await queryOne('SELECT nama FROM rekening_kas WHERE kode = ? AND id <> ?', [kode, kecualiId]);
    if (r) {
      const msg = `Kode ${kode} sudah dipakai rekening "${r.nama}"`;
      throw new AppError(409, 'DUPLICATE', msg, { kode: msg });
    }
  }
  if (akunId) {
    const r = await queryOne('SELECT r.nama, a.kode FROM rekening_kas r JOIN akun a ON a.id = r.akun_id WHERE r.akun_id = ? AND r.id <> ?', [akunId, kecualiId]);
    if (r) {
      const msg = `Akun ${r.kode} sudah dipakai rekening "${r.nama}". Buat akun kas/bank baru di Bagan Akun untuk rekening ini.`;
      throw new AppError(409, 'DUPLICATE', msg, { akun_id: msg });
    }
  }
}

kasRouter.post('/rekening', requirePermission('kasbank.kelola', 'akuntansi.master'), validate({ body: rekeningSchema }), async (req, res) => {
  await assertAkunKas(req.body.akun_id);
  await assertRekeningUnik(req.body);
  const b = req.body;
  const r = await query('INSERT INTO rekening_kas (kode, nama, jenis, nama_bank, no_rekening, akun_id, aktif) VALUES (?, ?, ?, ?, ?, ?, ?)', [b.kode, b.nama, b.jenis, b.nama_bank ?? null, b.no_rekening ?? null, b.akun_id, b.aktif ? 1 : 0]);
  await audit(req, { aksi: 'CREATE', entitas: 'rekening_kas', entitasId: r.insertId, data: b });
  return created(res, await queryOne('SELECT * FROM rekening_kas WHERE id = ?', [r.insertId]));
});

kasRouter.patch('/rekening/:id', requirePermission('kasbank.kelola', 'akuntansi.master'), validate({ body: partialUpdate(rekeningSchema) }), async (req, res) => {
  const id = paramId(req);
  if (req.body.akun_id) await assertAkunKas(req.body.akun_id);
  await assertRekeningUnik(req.body, id);
  const entries = Object.entries(req.body).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (entries.length) {
    const r = await query(`UPDATE rekening_kas SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
    if (!r.affectedRows) throw NotFound('Rekening');
  }
  await audit(req, { aksi: 'UPDATE', entitas: 'rekening_kas', entitasId: id, data: req.body });
  return ok(res, await queryOne('SELECT * FROM rekening_kas WHERE id = ?', [id]));
});

// ---- Transaksi kas ------------------------------------------------------------
kasRouter.get('/kas', requirePermission('kasbank.lihat', 'akuntansi.lihat'), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.query);
  const params = [dari, sampai];
  let filter = '';
  if (req.query.rekening_id) {
    filter = ' AND (t.rekening_id = ? OR t.rekening_tujuan_id = ?)';
    params.push(Number(req.query.rekening_id), Number(req.query.rekening_id));
  }
  const rows = await query(
    `SELECT t.*, r.nama AS rekening_nama, r2.nama AS rekening_tujuan_nama, a.kode AS akun_lawan_kode, a.nama AS akun_lawan_nama, j.no_jurnal, j.status AS jurnal_status, u.nama AS dibuat_nama
       FROM transaksi_kas t JOIN rekening_kas r ON r.id = t.rekening_id LEFT JOIN rekening_kas r2 ON r2.id = t.rekening_tujuan_id
       LEFT JOIN akun a ON a.id = t.akun_lawan_id LEFT JOIN jurnal j ON j.id = t.jurnal_id LEFT JOIN pengguna u ON u.id = t.created_by
      WHERE t.tanggal BETWEEN ? AND ? ${filter} ORDER BY t.tanggal DESC, t.id DESC LIMIT 1000`,
    params,
  );
  return ok(res, rows);
});

const kasSchema = z.object({
  jenis: z.enum(['MASUK', 'KELUAR', 'TRANSFER']),
  tanggal: zx.date(),
  rekening_id: zx.id('Rekening wajib dipilih'),
  rekening_tujuan_id: zx.optId(),
  akun_lawan_id: zx.optId(),
  unit_id: zx.optId(),
  jumlah: zx.num(z.number().positive('Jumlah harus > 0').max(999_999_999_999)),
  keterangan: zx.str(255, 'Keterangan wajib diisi'),
  // Bukti kas: "Diterima dari" (BKM) / "Dibayarkan kepada" (BKK) & no. cek/slip/referensi transfer.
  pihak: zx.optStr(120),
  referensi: zx.optStr(60),
});

/** Saldo buku (semua tanggal, jurnal efektif) sebuah akun kas dalam sen. */
export async function saldoAkunSen(conn, akunId, per = null) {
  const r = await queryOne(
    `SELECT COALESCE(SUM(d.debit) - SUM(d.kredit), 0) AS saldo FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
      WHERE d.akun_id = ? AND j.status IN ${EFEKTIF}${per ? ' AND j.tanggal <= ?' : ''}`,
    per ? [akunId, per] : [akunId],
    conn,
  );
  return toSen(r.saldo);
}

/**
 * Buat transaksi kas (BKM/BKK/TRF) + jurnalnya dalam transaksi DB yang sedang berjalan.
 * Dipakai menu Kas & Bank dan setoran shift kasir (billing/shift.service.js → TRANSFER kas kasir → bank).
 * `b` = isi kasSchema (+ shift_id opsional). Kembalian { id, no_bukti, jurnal, peringatan_anggaran }.
 */
export async function buatTransaksiKas(conn, b, userId) {
  if (b.jenis === 'TRANSFER' && (!b.rekening_tujuan_id || b.rekening_tujuan_id === b.rekening_id)) throw BadRequest('Pilih rekening tujuan yang berbeda');
  if (b.jenis !== 'TRANSFER' && !b.akun_lawan_id) throw BadRequest('Akun lawan (pendapatan/beban/dll.) wajib dipilih');
  await assertPeriodeBuka(conn, b.tanggal);
  const rek = await queryOne('SELECT * FROM rekening_kas WHERE id = ? AND aktif = 1', [b.rekening_id], conn);
  if (!rek) throw NotFound('Rekening');
  let lines;
  if (b.jenis === 'TRANSFER') {
    const tujuan = await queryOne('SELECT * FROM rekening_kas WHERE id = ? AND aktif = 1', [b.rekening_tujuan_id], conn);
    if (!tujuan) throw NotFound('Rekening tujuan');
    if (tujuan.akun_id === rek.akun_id) throw BadRequest('Rekening asal & tujuan memakai akun yang sama — transfer tidak mengubah saldo apa pun');
    lines = [dr(tujuan.akun_id, b.jumlah), cr(rek.akun_id, b.jumlah)];
  } else if (b.akun_lawan_id === rek.akun_id) {
    throw BadRequest('Akun lawan tidak boleh sama dengan akun rekening kas/bank');
  } else if (b.jenis === 'MASUK') lines = [dr(rek.akun_id, b.jumlah), cr(b.akun_lawan_id, b.jumlah, { unitId: b.unit_id ?? null })];
  else lines = [dr(b.akun_lawan_id, b.jumlah, { unitId: b.unit_id ?? null }), cr(rek.akun_id, b.jumlah)];

  // Kas kecil (imprest, akuntansi/kas-kecil.js): kas keluar dari rekening kas kecil = BON — batas per bon & saldo
  // tidak boleh minus; bon ditandai agar diganti pada pengisian kembali. Berlaku juga lewat menu Kas & Bank /
  // pelaksana persetujuan KAS_KELUAR (validasi diulang saat disetujui).
  let kasKecilId = b.kas_kecil_id ?? null;
  if (b.jenis === 'KELUAR') {
    const kk = await queryOne('SELECT * FROM kas_kecil WHERE rekening_id = ? FOR UPDATE', [rek.id], conn);
    if (kk) {
      if (!kk.aktif) throw Conflict(`Kas kecil ${kk.nama} nonaktif`);
      if (toSen(kk.batas_transaksi) > 0 && toSen(b.jumlah) > toSen(kk.batas_transaksi)) {
        throw Conflict(`Bon kas kecil maksimal Rp ${Number(kk.batas_transaksi).toLocaleString('id-ID')} per transaksi — di atas itu bayar lewat bank / kas besar`);
      }
      const saldo = await saldoAkunSen(conn, rek.akun_id);
      if (toSen(b.jumlah) > saldo) throw Conflict(`Saldo kas kecil ${kk.nama} tinggal Rp ${fromSen(saldo).toLocaleString('id-ID')} — ajukan pengisian kembali dulu`);
      kasKecilId = kk.id;
    }
  }
  // Paket F2 (N3-20): peringatan/blokir anggaran untuk kas keluar (sebelum jurnal ditulis).
  const peringatanAnggaran = b.jenis === 'KELUAR' ? await periksaAnggaran(conn, { tanggal: b.tanggal, lines }) : [];
  const no = await nextDailyNo(conn, b.jenis === 'MASUK' ? 'BKM' : b.jenis === 'KELUAR' ? 'BKK' : 'TRF', new Date(`${b.tanggal}T00:00:00`));
  const j = await createJurnal(conn, { tanggal: b.tanggal, sumber: `KAS_${b.jenis}`, keterangan: `${no} — ${b.keterangan}`, lines, userId });
  const r = await query(
    `INSERT INTO transaksi_kas (no_bukti, tanggal, jenis, rekening_id, rekening_tujuan_id, akun_lawan_id, unit_id, jumlah, keterangan, pihak, referensi, shift_id, kas_kecil_id, jurnal_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [no, b.tanggal, b.jenis, b.rekening_id, b.rekening_tujuan_id ?? null, b.akun_lawan_id ?? null, b.unit_id ?? null, b.jumlah, b.keterangan, b.pihak ?? null, b.referensi ?? null, b.shift_id ?? null, kasKecilId, j.id, userId],
    conn,
  );
  return { id: r.insertId, no_bukti: no, jurnal: j, peringatan_anggaran: peringatanAnggaran };
}

kasRouter.post('/kas', requirePermission('kasbank.kelola'), validate({ body: kasSchema }), async (req, res) => {
  const b = req.body;
  const hasil = await transaction(async (conn) => {
    // Kas keluar di atas batas (Pengaturan → Persetujuan) → diajukan; dijalankan saat disetujui pengguna lain.
    if (b.jenis === 'KELUAR') {
      await assertPeriodeBuka(conn, b.tanggal);
      const rek = await queryOne('SELECT nama FROM rekening_kas WHERE id = ? AND aktif = 1', [b.rekening_id], conn);
      if (!rek) throw NotFound('Rekening');
      if (!b.akun_lawan_id) throw BadRequest('Akun lawan (pendapatan/beban/dll.) wajib dipilih');
      const p = await mintaPersetujuanBila(conn, {
        jenis: 'KAS_KELUAR',
        nominal: b.jumlah,
        ringkasan: `Kas keluar ${rek.nama}${b.pihak ? ` kepada ${b.pihak}` : ''} — ${b.keterangan}`,
        data: b,
        userId: req.user.id,
      });
      if (p) return p;
    }
    return buatTransaksiKas(conn, b, req.user.id);
  });
  if (hasil.menunggu_persetujuan) {
    await audit(req, { aksi: 'CREATE', entitas: 'persetujuan_nilai', entitasId: hasil.pengajuan_id, data: { jenis: 'KAS_KELUAR', ...b } });
    return res.status(202).json({ success: true, data: hasil });
  }
  await audit(req, { aksi: 'CREATE', entitas: 'transaksi_kas', entitasId: hasil.id, data: b });
  return created(res, hasil);
});

/**
 * Detail satu transaksi kas untuk BUKTI KAS (cetak BKM/BKK/TRF): rekening, akun lawan, jurnal & barisnya
 * (status DIBATALKAN bila jurnalnya dibalik di menu Jurnal), pembuat, shift setoran.
 */
export async function detailTransaksiKas(id) {
  const t = await queryOne(
    `SELECT t.*, r.kode AS rekening_kode, r.nama AS rekening_nama, r.jenis AS rekening_jenis, r.nama_bank, r.no_rekening,
            r2.kode AS rekening_tujuan_kode, r2.nama AS rekening_tujuan_nama, r2.nama_bank AS tujuan_nama_bank, r2.no_rekening AS tujuan_no_rekening,
            a.kode AS akun_lawan_kode, a.nama AS akun_lawan_nama, un.nama AS unit_nama,
            j.no_jurnal, j.status AS jurnal_status, u.nama AS dibuat_nama, s.no_shift
       FROM transaksi_kas t JOIN rekening_kas r ON r.id = t.rekening_id LEFT JOIN rekening_kas r2 ON r2.id = t.rekening_tujuan_id
       LEFT JOIN akun a ON a.id = t.akun_lawan_id LEFT JOIN unit un ON un.id = t.unit_id LEFT JOIN jurnal j ON j.id = t.jurnal_id
       LEFT JOIN pengguna u ON u.id = t.created_by LEFT JOIN kasir_shift s ON s.id = t.shift_id
      WHERE t.id = ?`,
    [id],
  );
  if (!t) throw NotFound('Transaksi kas');
  const baris = t.jurnal_id
    ? await query(
        `SELECT d.debit, d.kredit, d.keterangan, a.kode AS akun_kode, a.nama AS akun_nama FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id
          WHERE d.jurnal_id = ? ORDER BY d.debit DESC, d.id`,
        [t.jurnal_id],
      )
    : [];
  return { ...t, jumlah: Number(t.jumlah), baris: baris.map((b) => ({ ...b, debit: Number(b.debit), kredit: Number(b.kredit) })) };
}

kasRouter.get('/kas/:id', requirePermission('kasbank.lihat', 'akuntansi.lihat', 'kasir.shift_kelola'), async (req, res) => ok(res, await detailTransaksiKas(paramId(req))));

// ---- Rekonsiliasi bank ----------------------------------------------------------

/** Parse angka format Indonesia ("1.234.567,50") maupun internasional ("1234567.50"). */
export function parseAngka(s) {
  // Tanda minus / kurung akuntansi dibuang lebih dulu: "-1.000.000" dan "(1.000.000)" sebelumnya
  // gagal dikenali pola ribuan → Number("-1.000.000") = NaN → impor ditolak.
  let t = String(s ?? '').trim().replace(/[^\d,.]/g, '');
  if (!t) return 0;
  if (t.includes(',') && t.includes('.')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (t.includes(',')) t = /,\d{1,2}$/.test(t) ? t.replace(',', '.') : t.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  if (!Number.isFinite(n)) throw BadRequest(`Angka tidak valid: ${s}`);
  return Math.abs(n);
}

/** Parse tanggal dd/mm/yyyy, dd-mm-yyyy, atau yyyy-mm-dd. */
export function parseTanggal(s) {
  const t = String(s ?? '').trim();
  let out = null;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) out = `${m[1]}-${m[2]}-${m[3]}`;
  else if ((m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/))) out = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  // Tolak tanggal mustahil (mis. 31/02 atau bulan 13) — MySQL strict akan menolak dengan error 500.
  const d = out ? new Date(`${out}T00:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== out) throw BadRequest(`Tanggal tidak valid: ${s}`);
  return out;
}

/** Pecah satu baris CSV (mendukung tanda kutip & pemisah ; atau ,). */
function splitCsv(line, sep) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (c === sep && !q) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

const imporSchema = z.object({ rekening_id: zx.id(), csv: z.string().min(10).max(2_000_000) });

kasRouter.post('/rekonsiliasi/impor', requirePermission('kasbank.kelola'), validate({ body: imporSchema }), async (req, res) => {
  const lines = req.body.csv.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const sep = (lines[0].match(/;/g)?.length ?? 0) > (lines[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const header = splitCsv(lines[0], sep).map((h) => h.toLowerCase());
  const idx = (names) => header.findIndex((h) => names.some((n) => h.includes(n)));
  const iT = idx(['tanggal', 'tgl', 'date']);
  const iK = idx(['keterangan', 'uraian', 'deskripsi', 'description']);
  const iD = idx(['debit', 'debet', 'keluar']);
  const iC = idx(['kredit', 'credit', 'masuk']);
  if (iT < 0 || iK < 0 || iD < 0 || iC < 0) throw BadRequest('Header CSV harus memuat kolom: tanggal, keterangan, debit, kredit');
  if (!(await queryOne('SELECT id FROM rekening_kas WHERE id = ?', [req.body.rekening_id]))) throw NotFound('Rekening');
  const batch = crypto.randomBytes(6).toString('hex');
  const rows = [];
  // Hash = isi baris + urutan kemunculan isi yang sama → impor ulang file yang sama
  // (atau rentang yang tumpang tindih) tidak menggandakan mutasi.
  const seen = new Map();
  for (const [n, line] of lines.slice(1).entries()) {
    const c = splitCsv(line, sep);
    try {
      const tanggal = parseTanggal(c[iT]);
      const debit = parseAngka(c[iD]);
      const kredit = parseAngka(c[iC]);
      if (!debit && !kredit) continue;
      const ket = (c[iK] || '-').slice(0, 255);
      const base = `${tanggal}|${ket}|${debit}|${kredit}`;
      const occ = (seen.get(base) ?? 0) + 1;
      seen.set(base, occ);
      const hash = crypto.createHash('sha1').update(`${base}|${occ}`).digest('hex');
      rows.push([req.body.rekening_id, tanggal, ket, debit, kredit, batch, hash]);
    } catch (e) {
      throw BadRequest(`Baris ${n + 2}: ${e.message}`);
    }
  }
  if (!rows.length) throw BadRequest('Tidak ada baris mutasi yang valid');
  const r = await query('INSERT IGNORE INTO mutasi_bank (rekening_id, tanggal, keterangan, debit, kredit, impor_batch, hash_baris) VALUES ?', [rows]);
  await audit(req, { aksi: 'CREATE', entitas: 'mutasi_bank', data: { rekening_id: req.body.rekening_id, baris: rows.length, masuk: r.affectedRows } });
  return ok(res, { dibaca: rows.length, diimpor: r.affectedRows, duplikat: rows.length - r.affectedRows, batch });
});

kasRouter.get('/rekonsiliasi', requirePermission('kasbank.lihat', 'kasbank.kelola'), async (req, res) => {
  const rekeningId = Number(req.query.rekening_id);
  if (!Number.isSafeInteger(rekeningId) || rekeningId <= 0) throw BadRequest('Pilih rekening');
  const rek = await queryOne('SELECT r.*, a.kode AS akun_kode FROM rekening_kas r JOIN akun a ON a.id = r.akun_id WHERE r.id = ?', [rekeningId]);
  if (!rek) throw NotFound('Rekening');
  const { dari, sampai } = tanggalRange(req.query);
  const [mutasi, buku, saldoBuku] = await Promise.all([
    query(
      `SELECT m.*, j.no_jurnal, d.debit AS buku_debit, d.kredit AS buku_kredit FROM mutasi_bank m
         LEFT JOIN jurnal_detail d ON d.id = m.jurnal_detail_id LEFT JOIN jurnal j ON j.id = d.jurnal_id
        WHERE m.rekening_id = ? AND m.tanggal BETWEEN ? AND ? ORDER BY m.tanggal, m.id`,
      [rekeningId, dari, sampai],
    ),
    query(
      `SELECT d.id AS jurnal_detail_id, j.no_jurnal, j.tanggal, j.keterangan, d.debit, d.kredit,
              (SELECT m.id FROM mutasi_bank m WHERE m.jurnal_detail_id = d.id) AS mutasi_id
         FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
        WHERE d.akun_id = ? AND j.status IN ${EFEKTIF} AND j.tanggal BETWEEN ? AND ? ORDER BY j.tanggal, j.id`,
      [rek.akun_id, dari, sampai],
    ),
    queryOne(`SELECT COALESCE(SUM(d.debit) - SUM(d.kredit), 0) AS s FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id WHERE d.akun_id = ? AND j.status IN ${EFEKTIF} AND j.tanggal <= ?`, [rek.akun_id, sampai]),
  ]);
  const belumBank = mutasi.filter((m) => !m.jurnal_detail_id);
  const belumBuku = buku.filter((b) => !b.mutasi_id);
  // Saldo bank menurut mutasi (kredit = masuk) dalam rentang.
  const netBank = mutasi.reduce((a, m) => a + toSen(m.kredit) - toSen(m.debit), 0);
  return ok(res, {
    rekening: rek, dari, sampai, mutasi, buku,
    ringkasan: {
      saldo_buku: Number(saldoBuku.s),
      mutasi_bank_bersih: fromSen(netBank),
      belum_cocok_bank: belumBank.length,
      belum_cocok_buku: belumBuku.length,
      nilai_belum_cocok_bank: fromSen(belumBank.reduce((a, m) => a + toSen(m.kredit) - toSen(m.debit), 0)),
      nilai_belum_cocok_buku: fromSen(belumBuku.reduce((a, b) => a + toSen(b.debit) - toSen(b.kredit), 0)),
    },
  });
});

/** Mutasi bank "kredit" (uang masuk) cocok dengan baris buku DEBIT, dan sebaliknya. */
const cocok = (m, d) => (toSen(m.kredit) > 0 ? toSen(m.kredit) === toSen(d.debit) : toSen(m.debit) === toSen(d.kredit));

kasRouter.post('/rekonsiliasi/otomatis', requirePermission('kasbank.kelola'), async (req, res) => {
  const rekeningId = Number(req.body?.rekening_id);
  if (!Number.isSafeInteger(rekeningId) || rekeningId <= 0) throw BadRequest('Pilih rekening');
  const { dari, sampai } = tanggalRange(req.body ?? {});
  const n = await transaction(async (conn) => {
    const rek = await queryOne('SELECT * FROM rekening_kas WHERE id = ?', [rekeningId], conn);
    if (!rek) throw NotFound('Rekening');
    const mutasi = await query('SELECT * FROM mutasi_bank WHERE rekening_id = ? AND jurnal_detail_id IS NULL AND tanggal BETWEEN ? AND ? ORDER BY tanggal, id FOR UPDATE', [rekeningId, dari, sampai], conn);
    const buku = await query(
      `SELECT d.id, d.debit, d.kredit, j.tanggal FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
        WHERE d.akun_id = ? AND j.status IN ${EFEKTIF} AND j.tanggal BETWEEN DATE_SUB(?, INTERVAL 3 DAY) AND DATE_ADD(?, INTERVAL 3 DAY)
          AND NOT EXISTS (SELECT 1 FROM mutasi_bank m WHERE m.jurnal_detail_id = d.id) ORDER BY j.tanggal, d.id`,
      [rek.akun_id, dari, sampai],
      conn,
    );
    const used = new Set();
    let count = 0;
    for (const m of mutasi) {
      const tm = Date.parse(m.tanggal);
      // Pilih kandidat dengan nominal sama & selisih tanggal terkecil (maks 3 hari).
      let best = null;
      for (const d of buku) {
        if (used.has(d.id) || !cocok(m, d)) continue;
        const diff = Math.abs(Date.parse(d.tanggal) - tm) / 86_400_000;
        if (diff <= 3 && (!best || diff < best.diff)) best = { d, diff };
      }
      if (best) {
        used.add(best.d.id);
        await query('UPDATE mutasi_bank SET jurnal_detail_id = ? WHERE id = ?', [best.d.id, m.id], conn);
        count++;
      }
    }
    return count;
  });
  return ok(res, { dicocokkan: n });
});

kasRouter.post('/rekonsiliasi/cocokkan', requirePermission('kasbank.kelola'), validate({ body: z.object({ mutasi_id: zx.id(), jurnal_detail_id: zx.id() }) }), async (req, res) => {
  await transaction(async (conn) => {
    const m = await queryOne('SELECT m.*, r.akun_id FROM mutasi_bank m JOIN rekening_kas r ON r.id = m.rekening_id WHERE m.id = ? FOR UPDATE', [req.body.mutasi_id], conn);
    if (!m) throw NotFound('Mutasi bank');
    if (m.jurnal_detail_id) throw Conflict('Mutasi sudah dicocokkan');
    const d = await queryOne(`SELECT d.* FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id WHERE d.id = ? AND j.status IN ${EFEKTIF}`, [req.body.jurnal_detail_id], conn);
    if (!d || d.akun_id !== m.akun_id) throw BadRequest('Baris jurnal bukan milik akun rekening ini');
    if (!cocok(m, d)) throw BadRequest('Nominal / arah mutasi tidak sama dengan baris jurnal');
    await query('UPDATE mutasi_bank SET jurnal_detail_id = ? WHERE id = ?', [d.id, m.id], conn);
  });
  return ok(res, { ok: true });
});

kasRouter.delete('/rekonsiliasi/:mutasiId', requirePermission('kasbank.kelola'), async (req, res) => {
  const r = await query('UPDATE mutasi_bank SET jurnal_detail_id = NULL WHERE id = ?', [paramId(req, 'mutasiId')]);
  if (!r.affectedRows) throw NotFound('Mutasi bank');
  return ok(res, { ok: true });
});
