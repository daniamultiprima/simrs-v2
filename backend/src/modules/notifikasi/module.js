/**
 * NOTIFIKASI — /api/v1/notifikasi
 *
 *   GET    /notifikasi/template              daftar template
 *   POST   /notifikasi/template              tambah
 *   PATCH  /notifikasi/template/:id          ubah
 *   DELETE /notifikasi/template/:id          hapus
 *   GET    /notifikasi/antrian               log & antrian pesan (filter status/kanal/tanggal)
 *   POST   /notifikasi/antrian/:id/ulang     kirim ulang pesan GAGAL
 *   POST   /notifikasi/antrian/:id/batal     batalkan pesan PENDING
 *   POST   /notifikasi/uji                   kirim pesan uji langsung
 *   GET    /notifikasi/preferensi/:pasienId  persetujuan pasien (WA / email)
 *   PUT    /notifikasi/preferensi/:pasienId
 *   GET    /notifikasi/kebijakan             kebijakan notifikasi proaktif (N2-24)
 *   PUT    /notifikasi/kebijakan
 *   GET    /notifikasi/optout?q=             daftar penerima yang berhenti berlangganan (STOP)
 *   POST   /notifikasi/optout                catat opt-out atas permintaan pasien { kanal, tujuan, alasan? }
 *   DELETE /notifikasi/optout/:id            hapus opt-out (pasien meminta berlangganan kembali)
 *   /notifikasi/wa/*                         webhook WhatsApp Cloud API & gateway, kotak masuk petugas (wa.routes.js)
 *   /notifikasi/wa-baileys/*                 WhatsApp scan QR (Baileys): status, hubungkan, putuskan, uji (wa-baileys.routes.js)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { catatOptout, hapusOptout, kirimLangsung, normalisasiHp, pesanOtp, registerTriggers, samarkan, startWorker, tujuanOptout } from './notifikasi.service.js';

// Nomor WA dinormalisasi dengan standar telepon (E.164) — nomor luar negeri diterima bila diawali "+kode negara".
const PESAN_WA_TIDAK_VALID = 'Nomor WhatsApp tidak valid (contoh 0812-3456-7890, atau +60 12-345 6789 untuk luar negeri)';
import { registerProaktif } from './proaktif.js';
import { KEBIJAKAN_SKEMA, invalidateKebijakanNotif, kebijakanNotif } from './kebijakan.js';
import { waInboxRouter, waPublikRouter } from './wa.routes.js';
import { waBaileysRouter } from './wa-baileys.routes.js';
import { mulaiOtomatis as mulaiWaBaileys } from './wa-baileys.js';

registerTriggers();
registerProaktif();
startWorker();
// WhatsApp scan QR: sambung otomatis bila integrasi aktif & sesi tertaut ada (tidak memblokir boot).
mulaiWaBaileys();

const router = Router();
router.use(requireAuth);
router.use('/wa-baileys', waBaileysRouter);

const PEMICU = [
  'KONTROL_H1', 'HASIL_SIAP', 'TAGIHAN_FINAL', 'TAGIHAN_LUNAS', 'SLIP_GAJI', 'OTP_PORTAL', 'MANUAL',
  // N2-24 / N3-07 (migrasi 711)
  'GILIRAN_DEKAT', 'OBAT_SIAP', 'SURVEI_KUNJUNGAN', 'KOMPLAIN_DITANGGAPI', 'RESEP_ULANG', 'PENGINGAT_OBAT', 'PENGGANTIAN_OBAT',
  // N3-10 cicilan piutang pasien (migrasi 727)
  'CICILAN_JATUH_TEMPO',
  // Pengingat imunisasi jatuh tempo/kejar (KMK 1098/2024, migrasi 807)
  'IMUNISASI_JATUH_TEMPO',
  // Pengingat ANC berikutnya & kunjungan nifas KF2–KF4 (Permenkes 21/2021, migrasi 805)
  'KIA_PENGINGAT_ANC', 'KIA_PENGINGAT_KF',
];
const templateSchema = z.object({
  kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{3,40}$/, 'Huruf besar, angka, garis bawah'),
  nama: zx.str(120),
  kanal: z.enum(['WA', 'EMAIL']),
  pemicu: z.enum(PEMICU),
  subjek: zx.optStr(150),
  isi: z.string().trim().min(5, 'Isi pesan terlalu pendek').max(2000),
  aktif: zx.bool().default(true),
  // [N2-31] Pemetaan template HSM WhatsApp Cloud API (wajib di luar jendela layanan 24 jam).
  wa_template_nama: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[a-z0-9_]{1,512}$/, 'Nama template Meta: huruf kecil, angka, garis bawah').nullable().optional()),
  wa_template_bahasa: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, 'Kode bahasa, mis. id atau en_US').nullable().optional()),
  wa_parameter: z.array(z.string().regex(/^[a-z_]{1,30}$/, 'Nama placeholder huruf kecil, mis. nama')).max(10, 'Maksimal 10 parameter').nullable().optional(),
  wa_kategori: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']).nullable().optional(),
});

/** Placeholder {x} di isi harus ada untuk setiap parameter template HSM (urutan {{1}}, {{2}}, ...). */
function cekParameterHsm(b) {
  if (!b.wa_parameter?.length) return;
  const ada = new Set([...String(b.isi ?? '').matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1]));
  const kurang = b.wa_parameter.filter((k) => !ada.has(k));
  if (kurang.length) throw BadRequest(`Parameter template HSM tidak ada di isi pesan: ${kurang.map((k) => `{${k}}`).join(', ')}`);
}
const nilaiKolom = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : Array.isArray(v) ? JSON.stringify(v) : v);

router.get('/template', requirePermission('notifikasi.kelola'), async (_req, res) => ok(res, await query('SELECT * FROM notifikasi_template ORDER BY pemicu, kanal, kode')));

router.post('/template', requirePermission('notifikasi.kelola'), validate({ body: templateSchema }), async (req, res) => {
  const b = req.body;
  if (b.pemicu === 'OTP_PORTAL' && !/\{kode\}/.test(b.isi)) throw BadRequest('Template OTP wajib memuat {kode}');
  cekParameterHsm(b);
  if (await queryOne('SELECT id FROM notifikasi_template WHERE kode = ?', [b.kode])) throw Conflict(`Kode template ${b.kode} sudah dipakai`);
  const r = await query(
    'INSERT INTO notifikasi_template (kode, nama, kanal, pemicu, subjek, isi, aktif, wa_template_nama, wa_template_bahasa, wa_parameter, wa_kategori) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [b.kode, b.nama, b.kanal, b.pemicu, b.subjek ?? null, b.isi, b.aktif ? 1 : 0, b.wa_template_nama ?? null, b.wa_template_bahasa ?? null, b.wa_parameter?.length ? JSON.stringify(b.wa_parameter) : null, b.wa_kategori ?? null],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'notifikasi_template', entitasId: r.insertId, data: b });
  return created(res, await queryOne('SELECT * FROM notifikasi_template WHERE id = ?', [r.insertId]));
});

router.patch('/template/:id', requirePermission('notifikasi.kelola'), validate({ body: partialUpdate(templateSchema.omit({ kode: true })) }), async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT * FROM notifikasi_template WHERE id = ?', [id]);
  if (!cur) throw NotFound('Template');
  const b = req.body;
  if ((b.pemicu ?? cur.pemicu) === 'OTP_PORTAL' && !/\{kode\}/.test(b.isi ?? cur.isi)) throw BadRequest('Template OTP wajib memuat {kode}');
  cekParameterHsm({ isi: b.isi ?? cur.isi, wa_parameter: b.wa_parameter !== undefined ? b.wa_parameter : cur.wa_parameter });
  const entries = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, k === 'wa_parameter' && Array.isArray(v) && !v.length ? null : v]);
  if (entries.length) {
    await query(`UPDATE notifikasi_template SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => nilaiKolom(v)), id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'notifikasi_template', entitasId: id, data: b });
  }
  return ok(res, await queryOne('SELECT * FROM notifikasi_template WHERE id = ?', [id]));
});

/**
 * Hapus template (mis. salah buat). Riwayat pesan tetap utuh — antrian menyimpan salinan isi
 * & kode template sebagai teks. Template pemicu otomatis yang dihapus = pesan itu tidak dikirim lagi.
 */
router.delete('/template/:id', requirePermission('notifikasi.kelola'), async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT * FROM notifikasi_template WHERE id = ?', [id]);
  if (!cur) throw NotFound('Template');
  await query('DELETE FROM notifikasi_template WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'notifikasi_template', entitasId: id, data: { kode: cur.kode, pemicu: cur.pemicu } });
  return ok(res, { id });
});

router.get('/antrian', requirePermission('notifikasi.kelola'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'n.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  for (const [k, col] of [['status', 'n.status'], ['kanal', 'n.kanal'], ['template', 'n.template_kode']]) {
    if (req.query[k]) {
      where.push(`${col} = ?`);
      params.push(String(req.query[k]));
    }
  }
  if (typeof req.query.tanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.tanggal)) {
    where.push('n.created_at >= ? AND n.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(req.query.tanggal, req.query.tanggal);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT n.id, n.template_kode, n.kanal, n.tujuan, n.subjek, n.status, n.percobaan, n.error, n.kirim_setelah, n.terkirim_at, n.created_at,
              n.ref_tipe, n.ref_id, n.provider, n.status_provider, n.status_provider_at, n.error_provider, p.no_rm, p.nama AS pasien_nama
         FROM notifikasi_antrian n LEFT JOIN pasien p ON p.id = n.pasien_id ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM notifikasi_antrian n ${w}`, params),
  ]);
  // Isi pesan OTP tidak pernah ditampilkan; tujuan disamarkan di daftar.
  return ok(res, rows.map((r) => ({ ...r, tujuan: samarkan(r.tujuan) })), pageMeta(paging, count.total));
});

router.get('/antrian/:id', requirePermission('notifikasi.kelola'), async (req, res) => {
  const r = await queryOne('SELECT * FROM notifikasi_antrian WHERE id = ?', [paramId(req)]);
  if (!r) throw NotFound('Pesan');
  const rahasia = pesanOtp(r);
  // Variabel template (bisa memuat kode OTP / data pribadi) tidak pernah dikirim ke browser.
  const { variabel: _v, ...aman } = r;
  return ok(res, { ...aman, tujuan: samarkan(r.tujuan), isi: rahasia ? '(isi kode OTP disembunyikan)' : r.isi });
});

router.post('/antrian/:id/ulang', requirePermission('notifikasi.kelola'), async (req, res) => {
  const r = await queryOne('SELECT status, template_kode, ref_tipe FROM notifikasi_antrian WHERE id = ?', [paramId(req)]);
  if (!r) throw NotFound('Pesan');
  if (r.status !== 'GAGAL') throw Conflict('Hanya pesan GAGAL yang bisa dikirim ulang');
  if (pesanOtp(r)) throw Conflict('Kode OTP kedaluwarsa tidak dikirim ulang — pasien meminta kode baru');
  await query("UPDATE notifikasi_antrian SET status = 'PENDING', percobaan = 0, kirim_setelah = NOW(), error = NULL WHERE id = ?", [paramId(req)]);
  await audit(req, { aksi: 'UPDATE', entitas: 'notifikasi_antrian', entitasId: paramId(req), data: { status: 'PENDING' } });
  return ok(res, { id: paramId(req) });
});

router.post('/antrian/:id/batal', requirePermission('notifikasi.kelola'), async (req, res) => {
  const r = await query("UPDATE notifikasi_antrian SET status = 'DIBATALKAN' WHERE id = ? AND status = 'PENDING'", [paramId(req)]);
  if (!r.affectedRows) throw Conflict('Pesan tidak dalam status PENDING');
  await audit(req, { aksi: 'UPDATE', entitas: 'notifikasi_antrian', entitasId: paramId(req), data: { status: 'DIBATALKAN' } });
  return ok(res, { id: paramId(req) });
});

const ujiSchema = z.object({
  kanal: z.enum(['WA', 'EMAIL']),
  tujuan: z.string().trim().min(5).max(150),
  subjek: zx.optStr(150),
  isi: z.string().trim().min(1).max(1000),
});
router.post('/uji', requirePermission('notifikasi.kelola'), validate({ body: ujiSchema }), async (req, res) => {
  const b = req.body;
  if (b.kanal === 'EMAIL' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.tujuan)) throw BadRequest('Alamat email tidak valid');
  if (b.kanal === 'WA' && !normalisasiHp(b.tujuan)) throw BadRequest(PESAN_WA_TIDAK_VALID);
  const started = Date.now();
  let hasil;
  try {
    await kirimLangsung({ kanal: b.kanal, tujuan: b.tujuan, subjek: b.subjek ?? 'Pesan uji SIMRS', isi: b.isi });
    hasil = { ok: true, pesan: 'Pesan terkirim' };
  } catch (err) {
    hasil = { ok: false, pesan: err.message };
  }
  await audit(req, { aksi: 'CREATE', entitas: 'notifikasi_uji', data: { kanal: b.kanal, tujuan: samarkan(b.tujuan), ok: hasil.ok } });
  return ok(res, { ...hasil, durasi_ms: Date.now() - started });
});

// ---- Persetujuan pasien -------------------------------------------------------
router.get('/preferensi/:pasienId', requirePermission('pasien.lihat', 'notifikasi.kelola'), async (req, res) => {
  const r = await queryOne('SELECT izin_wa, izin_email, updated_at, updated_by FROM pasien_notifikasi WHERE pasien_id = ?', [paramId(req, 'pasienId')]);
  return ok(res, { izin_wa: Boolean(r?.izin_wa), izin_email: Boolean(r?.izin_email), updated_at: r?.updated_at ?? null, oleh_pasien: r ? r.updated_by == null : false });
});
router.put(
  '/preferensi/:pasienId',
  requirePermission('pasien.ubah', 'notifikasi.kelola'),
  validate({ body: z.object({ izin_wa: zx.bool(), izin_email: zx.bool() }) }),
  async (req, res) => {
    const id = paramId(req, 'pasienId');
    if (!(await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [id]))) throw NotFound('Pasien');
    await query(
      `INSERT INTO pasien_notifikasi (pasien_id, izin_wa, izin_email, updated_by) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE izin_wa = VALUES(izin_wa), izin_email = VALUES(izin_email), updated_by = VALUES(updated_by)`,
      [id, req.body.izin_wa ? 1 : 0, req.body.izin_email ? 1 : 0, req.user.id],
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'pasien_notifikasi', entitasId: id, data: req.body });
    return ok(res, req.body);
  },
);

// ---- Kebijakan notifikasi proaktif (N2-24) -------------------------------------------------
router.get('/kebijakan', requirePermission('notifikasi.kelola'), async (_req, res) => {
  const nilai = await kebijakanNotif();
  return ok(res, Object.entries(KEBIJAKAN_SKEMA).map(([kunci, d]) => ({ kunci, label: d.label, nilai: nilai[kunci], bawaan: d.bawaan })));
});
const kebijakanSchema = z.object(Object.fromEntries(Object.entries(KEBIJAKAN_SKEMA).map(([k, d]) => [k, (typeof d.bawaan === 'number' ? zx.num(d.skema) : typeof d.bawaan === 'boolean' ? zx.bool() : d.skema).optional()])));
router.put('/kebijakan', requirePermission('notifikasi.kelola'), validate({ body: kebijakanSchema }), async (req, res) => {
  const entri = Object.entries(req.body).filter(([, v]) => v !== undefined);
  if (!entri.length) throw BadRequest('Tidak ada perubahan');
  for (const [k, v] of entri) {
    await query('INSERT INTO notifikasi_kebijakan (kunci, nilai, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)', [k, JSON.stringify(v), req.user.id]);
  }
  invalidateKebijakanNotif();
  await audit(req, { aksi: 'UPDATE', entitas: 'notifikasi_kebijakan', data: Object.fromEntries(entri) });
  const nilai = await kebijakanNotif();
  return ok(res, Object.entries(KEBIJAKAN_SKEMA).map(([kunci, d]) => ({ kunci, label: d.label, nilai: nilai[kunci], bawaan: d.bawaan })));
});

// ---- Opt-out (berhenti berlangganan) --------------------------------------------------------
router.get('/optout', requirePermission('notifikasi.kelola'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const t = q ? tujuanOptout(q.includes('@') ? 'EMAIL' : 'WA', q) : null;
  const rows = await query(
    `SELECT o.id, o.kanal, o.tujuan, o.sumber, o.alasan, o.created_at, u.nama AS oleh FROM notifikasi_optout o LEFT JOIN pengguna u ON u.id = o.created_by
      ${t ? 'WHERE o.tujuan = ?' : ''} ORDER BY o.id DESC LIMIT 200`,
    t ? [t] : [],
  );
  return ok(res, rows.map((r) => ({ ...r, tujuan: samarkan(r.tujuan) })));
});
const optoutSchema = z.object({ kanal: z.enum(['WA', 'EMAIL']), tujuan: z.string().trim().min(5).max(150), alasan: zx.optStr(255) });
router.post('/optout', requirePermission('notifikasi.kelola', 'pasien.ubah'), validate({ body: optoutSchema }), async (req, res) => {
  const b = req.body;
  if (b.kanal === 'EMAIL' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.tujuan)) throw BadRequest('Alamat email tidak valid');
  if (b.kanal === 'WA' && !normalisasiHp(b.tujuan)) throw BadRequest(PESAN_WA_TIDAK_VALID);
  const t = await catatOptout({ kanal: b.kanal, tujuan: b.tujuan, sumber: 'PETUGAS', alasan: b.alasan ?? null, userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'notifikasi_optout', data: { kanal: b.kanal, tujuan: samarkan(t) } });
  return created(res, { kanal: b.kanal, tujuan: samarkan(t) });
});
router.delete('/optout/:id', requirePermission('notifikasi.kelola'), async (req, res) => {
  const o = await queryOne('SELECT kanal, tujuan FROM notifikasi_optout WHERE id = ?', [paramId(req)]);
  if (!o) throw NotFound('Opt-out');
  await hapusOptout(o.kanal, o.tujuan);
  await audit(req, { aksi: 'DELETE', entitas: 'notifikasi_optout', entitasId: paramId(req), data: { kanal: o.kanal, tujuan: samarkan(o.tujuan) } });
  return ok(res, { id: paramId(req) });
});

// Webhook WhatsApp (publik, bertanda tangan) dipasang SEBELUM router ber-login; kotak masuk petugas ber-login.
const root = Router();
root.use('/wa', waPublikRouter);
root.use('/wa', waInboxRouter);
root.use(router);

export default { prefix: '/notifikasi', router: root };
