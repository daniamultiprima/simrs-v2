/**
 * INTEGRASI EDC/ECR KASIR (N3-11) — /api/v1/payment-gateway/edc
 *
 *   GET   /edc/terminal                         daftar terminal (kasir: hanya yang aktif)
 *   POST  /edc/terminal   PATCH /edc/terminal/:id   (edc.kelola)
 *   POST  /edc/terminal/:id/uji                 perintah ECHO ke terminal (edc.kelola)
 *   GET   /edc/transaksi?tanggal=&status=&tagihan_id=
 *   POST  /edc/transaksi { terminal_id, tagihan_id, metode, jumlah }   kirim nominal ke terminal & tunggu
 *         approval → bila DISETUJUI pembayaran dicatat otomatis (kuitansi, jurnal) memakai approval code
 *         sebagai referensi (menggantikan input manual). Header Idempotency-Key didukung.
 *   POST  /edc/transaksi/:id/konfirmasi { approval_code, rrn? }   TIDAK_PASTI → kasir memasukkan kode dari struk
 *   POST  /edc/transaksi/:id/batal { alasan }                     TIDAK_PASTI → tidak ada transaksi di terminal
 * Fallback manual tetap: form bayar kasir biasa dengan input no. approval.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { decryptSecret, encryptSecret } from '../../core/vault.js';
import { validate } from '../../middlewares/validate.js';
import { idempotent } from '../../middlewares/idempotency.js';
import { requirePermission } from '../../middlewares/auth.js';
import { guardKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { bayarDalamTransaksi, hitung, rp } from '../billing/billing.service.js';
import { EdcGagal, JENIS_BAYAR, assertHostLokal, kirimPerintah, tafsirBalasan } from './edc.adapter.js';

export const edcRouter = Router();
const KELOLA = requirePermission('edc.kelola');

// ---- Terminal ---------------------------------------------------------------
const KOLOM_PUBLIK = 'id, kode, nama, bank, unit_id, protokol, host, port, path, batas_waktu_detik, merchant_id, terminal_id, aktif, (token_enc IS NOT NULL) AS ada_token, created_at, updated_at';

edcRouter.get('/edc/terminal', requirePermission('kasir.lihat', 'edc.kelola'), async (req, res) => {
  const semua = req.query.semua === '1' && (req.user.izin.includes('*') || req.user.izin.includes('edc.kelola'));
  const rows = await query(`SELECT ${KOLOM_PUBLIK} FROM edc_terminal ${semua ? '' : 'WHERE aktif = 1'} ORDER BY kode`);
  return ok(res, rows.map((t) => ({ ...t, ada_token: Boolean(t.ada_token), value: t.id, label: `${t.kode} — ${t.nama}${t.bank ? ` (${t.bank})` : ''}` })));
});

const terminalSchema = z.object({
  kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,20}$/, 'Huruf besar, angka, - _ (2–20)'),
  nama: zx.str(100),
  bank: zx.optStr(60),
  unit_id: zx.optId(),
  protokol: z.enum(['HTTP_JSON', 'TCP_JSON']).default('HTTP_JSON'),
  host: zx.str(100, 'Host terminal wajib diisi'),
  port: zx.num(z.number().int().min(1, '1–65535').max(65535, '1–65535')),
  path: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^\/[A-Za-z0-9._~\-/]*$/, 'Diawali "/"').max(120).nullable().optional()),
  batas_waktu_detik: zx.num(z.number().int().min(10, 'Minimal 10 detik').max(300, 'Maksimal 300 detik')).default(120),
  merchant_id: zx.optStr(40),
  terminal_id: zx.optStr(40),
  token: z.string().trim().max(500).nullable().optional(), // "" = tidak diubah, null = hapus
  aktif: zx.bool().default(true),
}).strict();

async function terminalPublik(id) {
  const t = await queryOne(`SELECT ${KOLOM_PUBLIK} FROM edc_terminal WHERE id = ?`, [id]);
  return t ? { ...t, ada_token: Boolean(t.ada_token), aktif: Boolean(t.aktif) } : t;
}

async function simpanTerminal(b, id = null) {
  if (b.host !== undefined) b.host = await assertHostLokal(b.host);
  if (b.kode) {
    const ada = await queryOne('SELECT id FROM edc_terminal WHERE kode = ? AND id <> ?', [b.kode, id ?? 0]);
    if (ada) throw new AppError(409, 'DUPLICATE', `Kode ${b.kode} sudah dipakai`, { kode: 'Sudah dipakai' });
  }
  const kolom = ['kode', 'nama', 'bank', 'unit_id', 'protokol', 'host', 'port', 'path', 'batas_waktu_detik', 'merchant_id', 'terminal_id', 'aktif'];
  const e = kolom.filter((k) => b[k] !== undefined).map((k) => [k, typeof b[k] === 'boolean' ? (b[k] ? 1 : 0) : b[k]]);
  if (b.token === null) e.push(['token_enc', null]);
  else if (typeof b.token === 'string' && b.token) e.push(['token_enc', encryptSecret({ token: b.token })]);
  if (id) {
    if (!e.length) throw BadRequest('Tidak ada perubahan');
    const r = await query(`UPDATE edc_terminal SET ${e.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...e.map(([, v]) => v), id]);
    if (!r.affectedRows) throw NotFound('Terminal EDC');
    return id;
  }
  const r = await query(`INSERT INTO edc_terminal (${e.map(([k]) => k).join(', ')}) VALUES (${e.map(() => '?').join(', ')})`, e.map(([, v]) => v));
  return r.insertId;
}

edcRouter.post('/edc/terminal', KELOLA, validate({ body: terminalSchema }), async (req, res) => {
  const id = await simpanTerminal({ ...req.body });
  await audit(req, { aksi: 'CREATE', entitas: 'edc_terminal', entitasId: id, data: { ...req.body, token: req.body.token ? '(diisi)' : undefined } });
  return created(res, await terminalPublik(id));
});

edcRouter.patch('/edc/terminal/:id', KELOLA, validate({ body: partialUpdate(terminalSchema) }), async (req, res) => {
  const id = paramId(req);
  await simpanTerminal(Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)), id);
  await audit(req, { aksi: 'UPDATE', entitas: 'edc_terminal', entitasId: id, data: { ...req.body, token: req.body.token ? '(diubah)' : req.body.token } });
  return ok(res, await terminalPublik(id));
});

async function terminalLengkap(id, conn) {
  const t = await queryOne('SELECT * FROM edc_terminal WHERE id = ?', [id], conn);
  if (!t) throw NotFound('Terminal EDC');
  let token = null;
  try {
    token = t.token_enc ? decryptSecret(t.token_enc)?.token ?? null : null;
  } catch {
    throw new AppError(503, 'KONFIGURASI_SALAH', 'Token terminal tidak dapat dibaca (APP_KEY berubah?) — isi ulang token terminal');
  }
  return { ...t, token };
}

edcRouter.post('/edc/terminal/:id/uji', KELOLA, async (req, res) => {
  const t = await terminalLengkap(paramId(req));
  try {
    const j = await kirimPerintah({ ...t, batas_waktu_detik: 10 }, { command: 'ECHO', terminal_id: t.terminal_id ?? undefined });
    return ok(res, { ok: true, pesan: `Terminal menjawab: ${String(j?.status ?? j?.message ?? 'OK').slice(0, 100)}` });
  } catch (err) {
    if (err instanceof EdcGagal) return ok(res, { ok: false, pesan: err.message });
    throw err;
  }
});

// ---- Transaksi ------------------------------------------------------------------
const guardTagihanBody = guardKunjungan('tagihan_id', { resolve: async (req) => (await queryOne('SELECT kunjungan_id FROM tagihan WHERE id = ?', [Number(req.body?.tagihan_id)]))?.kunjungan_id });
const guardTrx = guardKunjungan('id', {
  resolve: async (req) => (await queryOne('SELECT t.kunjungan_id FROM edc_transaksi e JOIN tagihan t ON t.id = e.tagihan_id WHERE e.id = ?', [Number(req.params.id)]))?.kunjungan_id,
});

const SELECT_TRX = `SELECT e.*, t.no_tagihan, tm.kode AS terminal_kode, tm.nama AS terminal_nama, b.no_kwitansi, u.nama AS kasir_nama
  FROM edc_transaksi e JOIN tagihan t ON t.id = e.tagihan_id JOIN edc_terminal tm ON tm.id = e.terminal_id
  LEFT JOIN pembayaran b ON b.id = e.pembayaran_id LEFT JOIN pengguna u ON u.id = e.dibuat_oleh`;
const getTrx = async (id) => {
  const t = await queryOne(`${SELECT_TRX} WHERE e.id = ?`, [id]);
  if (!t) throw NotFound('Transaksi EDC');
  return { ...t, jumlah: rp(t.jumlah) };
};

edcRouter.get('/edc/transaksi', requirePermission('kasir.lihat'), async (req, res) => {
  const where = ['1=1'];
  const params = [];
  const tgl = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.tanggal ?? '')) ? String(req.query.tanggal) : null;
  if (tgl) {
    where.push('e.created_at >= ? AND e.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(tgl, tgl);
  } else where.push('e.created_at >= NOW() - INTERVAL 31 DAY');
  const STATUS = ['MENUNGGU', 'DISETUJUI', 'DITOLAK', 'GAGAL', 'TIDAK_PASTI', 'PERLU_TINJAU', 'DIBATALKAN'];
  if (STATUS.includes(String(req.query.status))) {
    where.push('e.status = ?');
    params.push(String(req.query.status));
  }
  if (/^\d+$/.test(String(req.query.tagihan_id ?? ''))) {
    where.push('e.tagihan_id = ?');
    params.push(Number(req.query.tagihan_id));
  }
  const rows = await query(`${SELECT_TRX} WHERE ${where.join(' AND ')} ORDER BY e.id DESC LIMIT 200`, params);
  return ok(res, rows.map((t) => ({ ...t, jumlah: rp(t.jumlah) })));
});

/** Catat pembayaran kasir dari approval EDC (jalur kasir yang sama). */
async function catatPembayaran(id, { approval, rrn, kartu, sumber, kasirId }) {
  return transaction(async (conn) => {
    const e = await queryOne('SELECT * FROM edc_transaksi WHERE id = ? FOR UPDATE', [id], conn);
    if (e.pembayaran_id) return { status: 'DISETUJUI', pembayaran_id: e.pembayaran_id };
    try {
      const b = await bayarDalamTransaksi(conn, e.tagihan_id, { metode: e.metode, jumlah: rp(e.jumlah), referensi: `EDC:${approval}${rrn ? `/${rrn}` : ''}`.slice(0, 60) }, kasirId);
      await query("UPDATE edc_transaksi SET status = 'DISETUJUI', approval_code = ?, rrn = ?, kartu = ?, pembayaran_id = ?, sumber_approval = ?, selesai_at = NOW() WHERE id = ?", [
        approval, rrn ?? null, kartu ?? null, b.pembayaran_id, sumber, id,
      ], conn);
      return { status: 'DISETUJUI', pembayaran_id: b.pembayaran_id, no_kwitansi: b.no_kwitansi };
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      // Dana sudah disetujui terminal tetapi tagihan berubah (mis. dibayar cara lain) → tinjau & void di terminal.
      await query("UPDATE edc_transaksi SET status = 'PERLU_TINJAU', approval_code = ?, rrn = ?, kartu = ?, sumber_approval = ?, pesan = ?, selesai_at = NOW() WHERE id = ?", [
        approval, rrn ?? null, kartu ?? null, sumber, `Disetujui terminal tetapi gagal dicatat: ${err.message} — lakukan VOID di terminal`.slice(0, 255), id,
      ], conn);
      return { status: 'PERLU_TINJAU' };
    }
  });
}

/** Seperti catatPembayaran, tetapi kegagalan tak terduga tidak meninggalkan transaksi MENUNGGU yang mengunci tagihan. */
async function catatAman(id, p) {
  try {
    return await catatPembayaran(id, p);
  } catch (err) {
    await query("UPDATE edc_transaksi SET status = 'PERLU_TINJAU', approval_code = COALESCE(approval_code, ?), pesan = ?, selesai_at = NOW() WHERE id = ? AND status = 'MENUNGGU'", [p.approval, `Disetujui terminal tetapi gagal dicatat: ${err.message}`.slice(0, 255), id]);
    throw err;
  }
}

const mulaiSchema = z.object({
  terminal_id: zx.id('Pilih terminal EDC'),
  tagihan_id: zx.id('Tagihan wajib'),
  metode: z.enum(['DEBIT', 'KREDIT', 'QRIS'], { error: 'Pilih jenis pembayaran' }),
  jumlah: zx.num(z.number().int('Rupiah bulat').positive('Jumlah harus > 0').max(999_999_999_999)),
}).strict();

edcRouter.post('/edc/transaksi', requirePermission('kasir.bayar'), idempotent(), validate({ body: mulaiSchema }), guardTagihanBody, async (req, res) => {
  const b = req.body;
  const t = await terminalLengkap(b.terminal_id);
  if (!t.aktif) throw Conflict('Terminal EDC tidak aktif');
  const awal = await transaction(async (conn) => {
    const tg = await queryOne('SELECT * FROM tagihan WHERE id = ? FOR UPDATE', [b.tagihan_id], conn);
    if (!tg) throw NotFound('Tagihan');
    if (tg.status !== 'FINAL') throw Conflict(tg.status === 'TERBUKA' ? 'Finalkan tagihan terlebih dahulu' : `Tagihan berstatus ${tg.status}`);
    const sisa = hitung(tg).sisa;
    if (sisa <= 0) throw Conflict('Tagihan sudah lunas');
    if (b.jumlah > sisa) throw new AppError(422, 'VALIDATION_ERROR', `Jumlah melebihi sisa tagihan (${sisa})`, { jumlah: 'Melebihi sisa tagihan' });
    const online = await queryOne("SELECT order_id FROM pembayaran_online WHERE tagihan_id = ? AND status = 'MENUNGGU' LIMIT 1", [b.tagihan_id], conn);
    if (online) throw Conflict(`Masih ada pembayaran online yang menunggu (${online.order_id})`);
    // Proses yang terputus (server mati saat menunggu terminal) tidak boleh mengunci tagihan selamanya.
    await query("UPDATE edc_transaksi SET status = 'TIDAK_PASTI', pesan = 'Tidak ada hasil dari terminal (proses terputus) — cek struk terminal' WHERE tagihan_id = ? AND status = 'MENUNGGU' AND created_at < NOW() - INTERVAL 6 MINUTE", [b.tagihan_id], conn);
    const aktif = await queryOne("SELECT no_ref, status FROM edc_transaksi WHERE tagihan_id = ? AND status IN ('MENUNGGU','TIDAK_PASTI')", [b.tagihan_id], conn);
    if (aktif) throw Conflict(aktif.status === 'TIDAK_PASTI' ? `Transaksi EDC ${aktif.no_ref} belum pasti — konfirmasi atau batalkan dulu` : `Transaksi EDC ${aktif.no_ref} sedang berjalan`);
    const noRef = await nextDailyNo(conn, 'ECR');
    const r = await query('INSERT INTO edc_transaksi (no_ref, terminal_id, tagihan_id, metode, jumlah, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?)', [noRef, t.id, b.tagihan_id, b.metode, b.jumlah, req.user.id], conn);
    return { id: r.insertId, noRef };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'edc_transaksi', entitasId: awal.id, data: { ...b, no_ref: awal.noRef } });

  // Panggilan ke terminal DI LUAR transaksi DB (pasien butuh waktu untuk tap/gesek kartu).
  let hasil;
  try {
    const j = await kirimPerintah(t, { command: 'SALE', trx_id: awal.noRef, amount: b.jumlah, payment_type: JENIS_BAYAR[b.metode], merchant_id: t.merchant_id ?? undefined, terminal_id: t.terminal_id ?? undefined });
    hasil = tafsirBalasan(j);
  } catch (err) {
    if (!(err instanceof EdcGagal)) throw err;
    hasil = { status: err.pasti ? 'GAGAL' : 'TIDAK_PASTI', pesan: err.message };
  }
  if (hasil.status === 'DISETUJUI') {
    await catatAman(awal.id, { approval: hasil.approval_code, rrn: hasil.rrn, kartu: hasil.kartu, sumber: 'TERMINAL', kasirId: req.user.id });
  } else {
    await query("UPDATE edc_transaksi SET status = ?, pesan = ?, selesai_at = IF(? = 'TIDAK_PASTI', NULL, NOW()) WHERE id = ? AND status = 'MENUNGGU'", [hasil.status, hasil.pesan?.slice(0, 255) ?? null, hasil.status, awal.id]);
  }
  const out = await getTrx(awal.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'edc_transaksi', entitasId: awal.id, data: { status: out.status, approval_code: out.approval_code, pembayaran_id: out.pembayaran_id } });
  return ok(res, out);
});

const konfirmasiSchema = z.object({
  approval_code: z.string({ error: 'Kode approval wajib diisi' }).trim().regex(/^[A-Za-z0-9]{2,12}$/, 'Kode approval 2–12 huruf/angka'),
  rrn: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[\w-]{1,30}$/, 'RRN tidak valid').nullable().optional()),
}).strict();

edcRouter.post('/edc/transaksi/:id/konfirmasi', requirePermission('kasir.bayar'), guardTrx, validate({ body: konfirmasiSchema }), async (req, res) => {
  const id = paramId(req);
  const klaim = await query("UPDATE edc_transaksi SET status = 'MENUNGGU' WHERE id = ? AND status = 'TIDAK_PASTI'", [id]);
  if (!klaim.affectedRows) throw Conflict('Hanya transaksi berstatus TIDAK PASTI yang dapat dikonfirmasi manual');
  await catatAman(id, { approval: req.body.approval_code, rrn: req.body.rrn ?? null, kartu: null, sumber: 'MANUAL', kasirId: req.user.id });
  const out = await getTrx(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'edc_transaksi', entitasId: id, data: { konfirmasi_manual: req.body, status: out.status } });
  return ok(res, out);
});

edcRouter.post('/edc/transaksi/:id/batal', requirePermission('kasir.bayar'), guardTrx, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }).strict() }), async (req, res) => {
  const id = paramId(req);
  const r = await query("UPDATE edc_transaksi SET status = 'DIBATALKAN', pesan = ?, selesai_at = NOW() WHERE id = ? AND status = 'TIDAK_PASTI'", [req.body.alasan, id]);
  if (!r.affectedRows) throw Conflict('Hanya transaksi berstatus TIDAK PASTI yang dapat dibatalkan');
  await audit(req, { aksi: 'UPDATE', entitas: 'edc_transaksi', entitasId: id, data: { status: 'DIBATALKAN', alasan: req.body.alasan } });
  return ok(res, await getTrx(id));
});
