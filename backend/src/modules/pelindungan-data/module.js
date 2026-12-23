/**
 * PELINDUNGAN DATA PRIBADI — /api/v1/pelindungan-data  (UU 27/2022 + PP 33/2026)
 *
 *   GET  /ringkasan                         angka kepatuhan (tiket terbuka/lewat, insiden, PKS, DPIA, DPO)
 *   GET  /pengaturan                        kontak DPO, kebijakan privasi, SLA (ubah: PUT /pengaturan/pdp)
 *   GET  /opsi                              integrasi (Konsol), templat consent, label
 *   ROPA     : GET/POST /ropa · GET/PATCH/DELETE /ropa/:id
 *   Prosesor : /prosesor (CRUD generik; lampiran PKS entitas 'pdp_prosesor')
 *   DPIA     : GET/POST /dpia · GET/PATCH /dpia/:id · POST /dpia/:id/ajukan · /dpia/:id/putuskan (pdp.dpo)
 *              POST /dpia/:id/revisi (versi baru)
 *   Insiden  : GET/POST /insiden · GET/PATCH /insiden/:id · POST /insiden/:id/pastikan · /notifikasi · /tutup
 *   Permintaan subjek data & salinan RM (izin permintaan_data.*):
 *     GET/POST /permintaan · GET /permintaan/:id · POST /permintaan/:id/verifikasi · /status · /selesaikan
 *     GET /permintaan/:id/retensi (cek retensi utk penghapusan) · GET /pasien/:id/consent · GET /pasien-cari
 *     PUT /permintaan/:id/rilis (siapkan) · POST /permintaan/:id/rilis/setujui · POST /permintaan/:id/serah
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, partialUpdate, zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { maskPribadi, maskDigits } from '../../core/mask.js';
import { INTEGRASI_DEF } from '../../core/integrasi.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { emitTo } from '../../realtime/socket.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import * as svc from './pdp.service.js';
import { buatPermintaan } from './permintaan.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';

registerLampiranEntitas('pdp_prosesor', { lihat: ['pdp.lihat', 'pdp.kelola', 'pdp.dpo'], tulis: ['pdp.kelola'], tipe: ['pdf', 'image'] });
registerLampiranEntitas('pdp_insiden', { lihat: ['pdp.insiden', 'pdp.dpo'], tulis: ['pdp.insiden'], tipe: ['pdf', 'image'] });
// Bukti otorisasi (surat kuasa, KTP, penetapan pengadilan) & tanda terima salinan.
registerLampiranEntitas('pdp_permintaan', { lihat: ['permintaan_data.lihat', 'permintaan_data.kelola', 'permintaan_data.setujui', 'permintaan_data.serahkan'], tulis: ['permintaan_data.kelola', 'permintaan_data.serahkan'], tipe: ['pdf', 'image'] });

const router = Router();
router.use(requireAuth);

const pdpLihat = requirePermission('pdp.lihat', 'pdp.kelola', 'pdp.dpo', 'pdp.insiden');
const pdpKelola = requirePermission('pdp.kelola');
const insidenIzin = requirePermission('pdp.insiden', 'pdp.dpo');
const reqLihat = requirePermission('permintaan_data.lihat', 'permintaan_data.kelola', 'permintaan_data.setujui', 'permintaan_data.serahkan', 'pdp.dpo');
const reqKelola = requirePermission('permintaan_data.kelola');
const strArr = (max = 20) => z.array(z.string().trim().min(1).max(120)).max(max).default([]);

// =============================================================================
// RINGKASAN, PENGATURAN, OPSI
// =============================================================================
// Angka agregat saja (tanpa data pribadi) — terbuka bagi semua izin PDP & permintaan data (layar /pelepasan-informasi).
const semuaIzinPdp = requirePermission('pdp.lihat', 'pdp.kelola', 'pdp.dpo', 'pdp.insiden', 'permintaan_data.lihat', 'permintaan_data.kelola', 'permintaan_data.setujui', 'permintaan_data.serahkan');
router.get('/ringkasan', semuaIzinPdp, async (_req, res) => {
  const [[t], [ins], [prs], [dp], [ro], cfg] = await Promise.all([
    query(`SELECT SUM(status NOT IN ('SELESAI','DITOLAK','DIBATALKAN')) AS terbuka,
                  SUM(status NOT IN ('SELESAI','DITOLAK','DIBATALKAN') AND eskalasi_level = 2) AS lewat,
                  SUM(status NOT IN ('SELESAI','DITOLAK','DIBATALKAN') AND eskalasi_level = 1) AS mendekati,
                  SUM(status = 'SELESAI' AND selesai_at >= NOW() - INTERVAL 30 DAY) AS selesai_30
             FROM pdp_permintaan`),
    query(`SELECT SUM(status NOT IN ('DITUTUP','BUKAN_INSIDEN')) AS terbuka,
                  SUM(wajib_notifikasi = 1 AND status IN ('DIPASTIKAN','DITANGANI') AND (notif_subjek_at IS NULL OR notif_lembaga_at IS NULL)) AS belum_notifikasi,
                  SUM(wajib_notifikasi = 1 AND tenggat_notifikasi_at < NOW() AND (notif_subjek_at IS NULL OR notif_lembaga_at IS NULL) AND status NOT IN ('DITUTUP','BUKAN_INSIDEN')) AS notifikasi_lewat
             FROM pdp_insiden`),
    query(`SELECT SUM(status = 'AKTIF') AS aktif, SUM(status = 'AKTIF' AND klausul_pdp = 0) AS tanpa_klausul,
                  SUM(status = 'AKTIF' AND berlaku_sampai IS NOT NULL AND berlaku_sampai < CURDATE()) AS kedaluwarsa,
                  SUM(status = 'AKTIF' AND berlaku_sampai BETWEEN CURDATE() AND CURDATE() + INTERVAL 60 DAY) AS segera_berakhir
             FROM pdp_prosesor WHERE deleted_at IS NULL`),
    query("SELECT SUM(status = 'DIAJUKAN') AS menunggu_dpo, SUM(status = 'DISETUJUI') AS disetujui FROM pdp_dpia"),
    query(`SELECT SUM(status = 'AKTIF') AS aktif, SUM(status = 'DRAF') AS draf,
                  SUM(status = 'AKTIF' AND perlu_dpia = 1 AND NOT EXISTS (SELECT 1 FROM pdp_dpia d WHERE d.ropa_id = r.id AND d.status = 'DISETUJUI')) AS dpia_kurang,
                  SUM(status = 'AKTIF' AND tinjau_berikut < CURDATE()) AS perlu_tinjau
             FROM pdp_ropa r WHERE deleted_at IS NULL`),
    svc.pengaturanPdp(),
  ]);
  const n = (v) => Number(v ?? 0);
  return ok(res, {
    permintaan: { terbuka: n(t.terbuka), lewat: n(t.lewat), mendekati: n(t.mendekati), selesai_30: n(t.selesai_30) },
    insiden: { terbuka: n(ins.terbuka), belum_notifikasi: n(ins.belum_notifikasi), notifikasi_lewat: n(ins.notifikasi_lewat) },
    prosesor: { aktif: n(prs.aktif), tanpa_klausul: n(prs.tanpa_klausul), kedaluwarsa: n(prs.kedaluwarsa), segera_berakhir: n(prs.segera_berakhir) },
    dpia: { menunggu_dpo: n(dp.menunggu_dpo), disetujui: n(dp.disetujui) },
    ropa: { aktif: n(ro.aktif), draf: n(ro.draf), dpia_kurang: n(ro.dpia_kurang), perlu_tinjau: n(ro.perlu_tinjau) },
    dpo_terisi: Boolean(cfg.dpo_nama && (cfg.dpo_email || cfg.dpo_telepon)),
    berlaku_pp: '2027-01-16',
  });
});

// Kontak DPO/lembaga & SLA (bukan rahasia — kontak DPO juga tampil di portal publik); dibutuhkan register insiden & loket permintaan.
router.get('/pengaturan', semuaIzinPdp, async (_req, res) => ok(res, await svc.pengaturanPdp()));

router.get('/opsi', pdpLihat, async (_req, res) => {
  const [integrasi, consent] = await Promise.all([query('SELECT kode, aktif FROM integrasi'), query('SELECT kode, nama, jenis FROM consent_template WHERE aktif = 1 ORDER BY nama')]);
  const aktif = new Map(integrasi.map((r) => [r.kode, Number(r.aktif)]));
  return ok(res, {
    integrasi: Object.entries(INTEGRASI_DEF).map(([kode, d]) => ({ kode, nama: d.nama, aktif: aktif.get(kode) ?? 0 })),
    consent_template: consent,
    pemicu_dpia: svc.PEMICU_DPIA,
  });
});

// =============================================================================
// ROPA
// =============================================================================
const ropaSchema = z.object({
  kode: z.string().trim().regex(/^[A-Z0-9][A-Z0-9-]{1,29}$/, 'Kode huruf besar/angka/-, maks 30'),
  nama: zx.str(200),
  unit_pemilik: zx.optStr(120),
  tujuan: zx.str(1000, 'Tujuan pemrosesan wajib diisi'),
  dasar_pemrosesan: z.enum(['PERSETUJUAN', 'KONTRAK', 'KEWAJIBAN_HUKUM', 'KEPENTINGAN_VITAL', 'TUGAS_PUBLIK', 'KEPENTINGAN_SAH'], { error: 'Pilih dasar pemrosesan' }),
  dasar_hukum: zx.optStr(255),
  consent_template_kode: zx.optStr(40),
  kategori_subjek: strArr(),
  kategori_data: strArr(30),
  data_spesifik: zx.bool().default(false),
  data_anak: zx.bool().default(false),
  sumber_data: zx.optStr(255),
  sistem: zx.optStr(255),
  penerima: zx.optStr(500),
  transfer_luar_negeri: zx.bool().default(false),
  negara_tujuan: zx.optStr(120),
  retensi: zx.optStr(255),
  langkah_keamanan: zx.optStr(1000),
  perlu_dpia: zx.bool().default(false),
  status: z.enum(['DRAF', 'AKTIF', 'DIHENTIKAN']).default('DRAF'),
  ditinjau_at: zx.optDate(),
  tinjau_berikut: zx.optDate(),
  prosesor_ids: z.array(z.coerce.number().int().positive()).max(50).default([]),
});
const cekRopa = (b) => {
  const e = {};
  if (b.dasar_pemrosesan === 'PERSETUJUAN' && !b.consent_template_kode) e.consent_template_kode = 'Dasar persetujuan wajib ditautkan ke templat persetujuan (consent)';
  if (b.transfer_luar_negeri && !b.negara_tujuan) e.negara_tujuan = 'Negara tujuan wajib diisi untuk transfer ke luar negeri (UU PDP Ps. 56)';
  if (b.data_spesifik && b.status === 'AKTIF' && !b.langkah_keamanan) e.langkah_keamanan = 'Data spesifik wajib mencantumkan langkah keamanan';
  if (Object.keys(e).length) throw ValidationError(e);
};
const RO_JSON = ['kategori_subjek', 'kategori_data'];
const kolomRopa = (b) => Object.entries(b).filter(([k, v]) => k !== 'prosesor_ids' && v !== undefined).map(([k, v]) => [k, RO_JSON.includes(k) ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 1 : 0) : v]);

async function simpanProsesorRopa(conn, ropaId, ids) {
  await query('DELETE FROM pdp_ropa_prosesor WHERE ropa_id = ?', [ropaId], conn);
  if (!ids?.length) return;
  const ada = await query('SELECT id FROM pdp_prosesor WHERE id IN (?) AND deleted_at IS NULL', [ids], conn);
  if (ada.length !== new Set(ids).size) throw BadRequest('Sebagian prosesor tidak ditemukan');
  await query(`INSERT INTO pdp_ropa_prosesor (ropa_id, prosesor_id) VALUES ${ada.map(() => '(?, ?)').join(', ')}`, ada.flatMap((p) => [ropaId, p.id]), conn);
}
async function getRopa(id) {
  const r = await queryOne('SELECT * FROM pdp_ropa WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r) throw NotFound('Kegiatan pemrosesan');
  r.prosesor = await query('SELECT p.id, p.nama, p.jenis, p.status FROM pdp_ropa_prosesor rp JOIN pdp_prosesor p ON p.id = rp.prosesor_id WHERE rp.ropa_id = ? ORDER BY p.nama', [id]);
  r.dpia = await query("SELECT id, no_dpia, versi, status, tingkat FROM pdp_dpia WHERE ropa_id = ? AND status <> 'DIGANTI' ORDER BY id DESC", [id]);
  return r;
}

router.get('/ropa', pdpLihat, validate({ query: z.object({ status: z.enum(['DRAF', 'AKTIF', 'DIHENTIKAN']).optional(), q: z.string().trim().max(60).optional() }) }), async (req, res) => {
  const { status, q } = req.validQuery;
  const where = ['r.deleted_at IS NULL'];
  const p = [];
  if (status) where.push('r.status = ?'), p.push(status);
  if (q) where.push('(r.nama LIKE ? OR r.kode LIKE ? OR r.unit_pemilik LIKE ?)'), p.push(likeParam(q), likeParam(q), likeParam(q));
  const rows = await query(
    `SELECT r.*, (SELECT GROUP_CONCAT(pp.nama ORDER BY pp.nama SEPARATOR ', ') FROM pdp_ropa_prosesor rp JOIN pdp_prosesor pp ON pp.id = rp.prosesor_id WHERE rp.ropa_id = r.id) AS prosesor_nama,
            (SELECT d.status FROM pdp_dpia d WHERE d.ropa_id = r.id AND d.status <> 'DIGANTI' ORDER BY d.id DESC LIMIT 1) AS dpia_status
       FROM pdp_ropa r WHERE ${where.join(' AND ')} ORDER BY r.kode LIMIT 500`,
    p,
  );
  return ok(res, rows);
});
router.get('/ropa/:id', pdpLihat, async (req, res) => ok(res, await getRopa(paramId(req))));
router.post('/ropa', pdpKelola, validate({ body: ropaSchema }), async (req, res) => {
  cekRopa(req.body);
  const id = await transaction(async (conn) => {
    if (await queryOne('SELECT id FROM pdp_ropa WHERE kode = ?', [req.body.kode], conn)) throw Conflict(`Kode ${req.body.kode} sudah dipakai`);
    const cols = [...kolomRopa(req.body), ['created_by', req.user.id], ['updated_by', req.user.id]];
    const r = await query(`INSERT INTO pdp_ropa (${cols.map(([k]) => `\`${k}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map(([, v]) => v), conn);
    await simpanProsesorRopa(conn, r.insertId, req.body.prosesor_ids);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'pdp_ropa', entitasId: id, data: req.body });
  return created(res, await getRopa(id));
});
router.patch('/ropa/:id', pdpKelola, validate({ body: partialUpdate(ropaSchema) }), async (req, res) => {
  const id = paramId(req);
  const lama = await getRopa(id);
  cekRopa({ ...lama, ...req.body });
  await transaction(async (conn) => {
    if (req.body.kode && req.body.kode !== lama.kode && (await queryOne('SELECT id FROM pdp_ropa WHERE kode = ? AND id <> ?', [req.body.kode, id], conn))) throw Conflict(`Kode ${req.body.kode} sudah dipakai`);
    const cols = [...kolomRopa(req.body), ['updated_by', req.user.id]];
    await query(`UPDATE pdp_ropa SET ${cols.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map(([, v]) => v), id], conn);
    if (req.body.prosesor_ids) await simpanProsesorRopa(conn, id, req.body.prosesor_ids);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'pdp_ropa', entitasId: id, data: req.body });
  return ok(res, await getRopa(id));
});
router.delete('/ropa/:id', pdpKelola, async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE pdp_ropa SET deleted_at = NOW(), updated_by = ? WHERE id = ? AND deleted_at IS NULL', [req.user.id, id]);
  if (!r.affectedRows) throw NotFound('Kegiatan pemrosesan');
  await audit(req, { aksi: 'DELETE', entitas: 'pdp_ropa', entitasId: id });
  return ok(res, { id });
});

// =============================================================================
// PROSESOR / PKS (CRUD generik)
// =============================================================================
router.use(
  '/prosesor',
  createCrudRouter({
    table: 'pdp_prosesor',
    label: 'Prosesor',
    permission: 'pdp.kelola',
    lihat: ['pdp.lihat', 'pdp.dpo', 'pdp.insiden'],
    columns: `t.*, DATEDIFF(t.berlaku_sampai, CURDATE()) AS sisa_hari,
              (SELECT COUNT(*) FROM pdp_ropa_prosesor rp WHERE rp.prosesor_id = t.id) AS jumlah_ropa,
              (SELECT COUNT(*) FROM lampiran l WHERE l.entitas = 'pdp_prosesor' AND l.entitas_id = t.id AND l.deleted_at IS NULL) AS jumlah_dokumen`,
    searchable: ['t.nama', 't.layanan', 't.no_pks'],
    filters: { status: 't.status', jenis: 't.jenis' },
    sortable: { nama: 't.nama', berlaku_sampai: 't.berlaku_sampai' },
    defaultSort: 't.nama ASC',
    schema: z.object({
      nama: zx.str(150),
      jenis: z.enum(['VENDOR_SIMRS', 'PAYMENT_GATEWAY', 'PESAN_WA_SMS_EMAIL', 'CLOUD_HOSTING', 'LAB_RUJUKAN', 'ASURANSI_TPA', 'ARSIP_DOKUMEN', 'LAINNYA'], { error: 'Pilih jenis prosesor' }),
      layanan: zx.str(255, 'Layanan wajib diisi'),
      kode_integrasi: zx.optStr(40),
      kategori_data: strArr(30),
      lokasi_data: z.enum(['DALAM_NEGERI', 'LUAR_NEGERI', 'CAMPURAN']).default('DALAM_NEGERI'),
      negara: zx.optStr(120),
      no_pks: zx.optStr(80),
      tanggal_pks: zx.optDate(),
      berlaku_sampai: zx.optDate(),
      klausul_pdp: zx.bool().default(false),
      klausul_notifikasi_insiden: zx.bool().default(false),
      klausul_audit: zx.bool().default(false),
      kontak_nama: zx.optStr(120),
      kontak_email: zx.email(),
      kontak_telepon: zx.telepon(),
      status: z.enum(['AKTIF', 'BERAKHIR', 'DIHENTIKAN']).default('AKTIF'),
      catatan: zx.optStr(1000),
    }),
    beforeSave: (data, { req, id }) => {
      svc.assertKodeIntegrasi(data.kode_integrasi, INTEGRASI_DEF);
      if (data.lokasi_data && data.lokasi_data !== 'DALAM_NEGERI' && !data.negara) throw ValidationError({ negara: 'Negara lokasi data wajib diisi' });
      if (data.tanggal_pks && data.berlaku_sampai && data.berlaku_sampai < data.tanggal_pks) throw ValidationError({ berlaku_sampai: 'Masa berlaku sebelum tanggal PKS' });
      return id ? { ...data, updated_by: req.user.id } : { ...data, created_by: req.user.id, updated_by: req.user.id };
    },
    beforeDelete: async (id) => {
      const r = await queryOne('SELECT COUNT(*) AS n FROM pdp_ropa_prosesor rp JOIN pdp_ropa r ON r.id = rp.ropa_id AND r.deleted_at IS NULL WHERE rp.prosesor_id = ?', [id]);
      if (Number(r.n)) throw Conflict('Prosesor masih tertaut ke kegiatan pemrosesan (ROPA) — lepas dahulu atau ubah status menjadi Dihentikan');
    },
  }),
);

// =============================================================================
// DPIA
// =============================================================================
const risikoSchema = z
  .array(
    z.object({
      risiko: zx.str(500),
      kemungkinan: zx.num(z.number().int().min(1).max(5)),
      dampak: zx.num(z.number().int().min(1).max(5)),
      mitigasi: zx.optStr(1000),
      kemungkinan_residu: zx.optNum(z.number().int().min(1).max(5)),
      dampak_residu: zx.optNum(z.number().int().min(1).max(5)),
    }),
  )
  .max(40)
  .default([]);
const dpiaSchema = z.object({
  judul: zx.str(200),
  ropa_id: zx.optId(),
  pemicu: z.array(z.enum(Object.keys(svc.PEMICU_DPIA))).max(10).default([]),
  deskripsi: zx.str(10000, 'Deskripsi pemrosesan wajib diisi'),
  kebutuhan: zx.optStr(10000),
  risiko: risikoSchema,
  tinjau_berikut: zx.optDate(),
});
const SELECT_DPIA = `SELECT d.*, r.kode AS ropa_kode, r.nama AS ropa_nama, u.nama AS dibuat_nama, v.nama AS diputus_nama
  FROM pdp_dpia d LEFT JOIN pdp_ropa r ON r.id = d.ropa_id LEFT JOIN pengguna u ON u.id = d.created_by LEFT JOIN pengguna v ON v.id = d.diputus_by`;
async function getDpia(id) {
  const d = await queryOne(`${SELECT_DPIA} WHERE d.id = ?`, [id]);
  if (!d) throw NotFound('DPIA');
  d.riwayat = await query('SELECT id, no_dpia, versi, status, tingkat, diputus_at, created_at FROM pdp_dpia WHERE grup_id = ? ORDER BY versi DESC', [d.grup_id ?? d.id]);
  return d;
}
const nilaiDpia = (b) => (b.risiko ? svc.evaluasiDpia(b.risiko) : {});
router.get('/dpia', pdpLihat, async (req, res) => {
  const semua = req.query.semua === '1';
  return ok(res, await query(`${SELECT_DPIA} ${semua ? '' : "WHERE d.status <> 'DIGANTI'"} ORDER BY d.id DESC LIMIT 300`));
});
router.get('/dpia/:id', pdpLihat, async (req, res) => ok(res, await getDpia(paramId(req))));
router.post('/dpia', pdpKelola, validate({ body: dpiaSchema }), async (req, res) => {
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'DPIA');
    const b = req.body;
    const r = await query(
      `INSERT INTO pdp_dpia (no_dpia, versi, judul, ropa_id, pemicu, deskripsi, kebutuhan, risiko, skor_tertinggi, tingkat, tinjau_berikut, created_by)
       VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.judul, b.ropa_id ?? null, JSON.stringify(b.pemicu), b.deskripsi, b.kebutuhan ?? null, JSON.stringify(b.risiko), nilaiDpia(b).skor_tertinggi ?? null, nilaiDpia(b).tingkat ?? null, b.tinjau_berikut ?? null, req.user.id],
      conn,
    );
    await query('UPDATE pdp_dpia SET grup_id = id WHERE id = ?', [r.insertId], conn);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'pdp_dpia', entitasId: id, data: { judul: req.body.judul, ropa_id: req.body.ropa_id } });
  return created(res, await getDpia(id));
});
router.patch('/dpia/:id', pdpKelola, validate({ body: partialUpdate(dpiaSchema) }), async (req, res) => {
  const id = paramId(req);
  const d = await getDpia(id);
  if (!['DRAF', 'PERLU_REVISI'].includes(d.status)) throw Conflict(`DPIA berstatus ${d.status} tidak dapat diubah — buat revisi (versi baru)`);
  const b = { ...req.body, ...nilaiDpia(req.body) };
  const cols = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, ['pemicu', 'risiko'].includes(k) ? JSON.stringify(v) : v]);
  if (cols.length) await query(`UPDATE pdp_dpia SET ${cols.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'pdp_dpia', entitasId: id, data: req.body });
  return ok(res, await getDpia(id));
});
router.post('/dpia/:id/ajukan', pdpKelola, async (req, res) => {
  const id = paramId(req);
  const d = await getDpia(id);
  if (!['DRAF', 'PERLU_REVISI'].includes(d.status)) throw Conflict('Hanya draf / perlu revisi yang dapat diajukan');
  if (!(d.risiko ?? []).length) throw BadRequest('Isi minimal satu risiko beserta mitigasinya sebelum diajukan ke DPO');
  if ((d.risiko ?? []).some((r) => !r.mitigasi)) throw BadRequest('Setiap risiko wajib memiliki rencana mitigasi');
  await query("UPDATE pdp_dpia SET status = 'DIAJUKAN', diajukan_at = NOW() WHERE id = ?", [id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'pdp_dpia', entitasId: id, data: { status: 'DIAJUKAN' } });
  return ok(res, await getDpia(id));
});
router.post(
  '/dpia/:id/putuskan',
  requirePermission('pdp.dpo'),
  validate({ body: z.object({ setuju: zx.bool(), saran_dpo: zx.str(5000, 'Saran/pendapat DPO wajib dicatat (PP 33/2026)') }) }),
  async (req, res) => {
    const id = paramId(req);
    const d = await getDpia(id);
    if (d.status !== 'DIAJUKAN') throw Conflict('DPIA belum diajukan');
    if (Number(d.created_by) === req.user.id) throw Forbidden('DPIA tidak boleh diputus oleh penyusunnya sendiri');
    await transaction(async (conn) => {
      await query('UPDATE pdp_dpia SET status = ?, saran_dpo = ?, diputus_by = ?, diputus_at = NOW() WHERE id = ?', [req.body.setuju ? 'DISETUJUI' : 'PERLU_REVISI', req.body.saran_dpo, req.user.id, id], conn);
      // Versi baru disetujui → versi lama yang disetujui menjadi DIGANTI.
      if (req.body.setuju) await query("UPDATE pdp_dpia SET status = 'DIGANTI' WHERE grup_id = ? AND id <> ? AND status = 'DISETUJUI'", [d.grup_id ?? id, id], conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'pdp_dpia', entitasId: id, data: { status: req.body.setuju ? 'DISETUJUI' : 'PERLU_REVISI' } });
    return ok(res, await getDpia(id));
  },
);
router.post('/dpia/:id/revisi', pdpKelola, async (req, res) => {
  const id = paramId(req);
  const d = await getDpia(id);
  if (d.status !== 'DISETUJUI') throw Conflict('Revisi dibuat dari DPIA yang sudah disetujui');
  const grup = d.grup_id ?? id;
  if (await queryOne("SELECT id FROM pdp_dpia WHERE grup_id = ? AND status IN ('DRAF','DIAJUKAN','PERLU_REVISI')", [grup])) throw Conflict('Sudah ada versi revisi yang sedang disusun');
  const baru = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'DPIA');
    const v = await queryOne('SELECT MAX(versi) AS v FROM pdp_dpia WHERE grup_id = ?', [grup], conn);
    const r = await query(
      `INSERT INTO pdp_dpia (no_dpia, grup_id, versi, judul, ropa_id, pemicu, deskripsi, kebutuhan, risiko, skor_tertinggi, tingkat, tinjau_berikut, created_by)
       SELECT ?, grup_id, ?, judul, ropa_id, pemicu, deskripsi, kebutuhan, risiko, skor_tertinggi, tingkat, tinjau_berikut, ? FROM pdp_dpia WHERE id = ?`,
      [no, Number(v.v) + 1, req.user.id, id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'pdp_dpia', entitasId: baru, data: { revisi_dari: id } });
  return created(res, await getDpia(baru));
});

// =============================================================================
// INSIDEN (kegagalan pelindungan data)
// =============================================================================
const insidenSchema = z.object({
  judul: zx.str(200),
  jenis: z.enum(['AKSES_TIDAK_SAH', 'KEBOCORAN', 'KEHILANGAN_PERANGKAT', 'RANSOMWARE_MALWARE', 'SALAH_KIRIM', 'PERUBAHAN_TIDAK_SAH', 'KETIDAKTERSEDIAAN', 'LAINNYA']),
  sumber_temuan: z.enum(['LOG_SISTEM', 'LAPORAN_PETUGAS', 'LAPORAN_PASIEN', 'PROSESOR', 'AUDIT', 'LAINNYA']).default('LAPORAN_PETUGAS'),
  waktu_kejadian: zx.datetimeLalu().optional().nullable(),
  waktu_diketahui: zx.datetimeLalu('Waktu diketahui wajib diisi'),
  kronologi: zx.str(10000, 'Kronologi wajib diisi'),
  kategori_data: strArr(30),
  data_spesifik: zx.bool().default(false),
  jumlah_subjek: zx.optNum(z.number().int().min(0).max(100_000_000)),
  dampak: zx.optStr(2000),
  tingkat: z.enum(['RENDAH', 'SEDANG', 'TINGGI', 'KRITIS']).default('SEDANG'),
  prosesor_id: zx.optId(),
  penahanan: zx.optStr(10000),
  pemulihan: zx.optStr(10000),
  wajib_notifikasi: zx.bool().default(true),
  alasan_tanpa_notifikasi: zx.optStr(500),
  pelajaran: zx.optStr(10000),
});
const SELECT_INSIDEN = `SELECT i.*, p.nama AS prosesor_nama, u.nama AS dibuat_nama,
    (SELECT COUNT(*) FROM lampiran l WHERE l.entitas = 'pdp_insiden' AND l.entitas_id = i.id AND l.deleted_at IS NULL) AS jumlah_bukti
  FROM pdp_insiden i LEFT JOIN pdp_prosesor p ON p.id = i.prosesor_id LEFT JOIN pengguna u ON u.id = i.created_by`;
async function getInsiden(id) {
  const r = await queryOne(`${SELECT_INSIDEN} WHERE i.id = ?`, [id]);
  if (!r) throw NotFound('Insiden');
  return r;
}
const kolomInsiden = (b) => Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, k === 'kategori_data' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 1 : 0) : v]);
const cekInsiden = (b) => {
  if (b.waktu_kejadian && b.waktu_diketahui && b.waktu_kejadian > b.waktu_diketahui) throw ValidationError({ waktu_kejadian: 'Waktu kejadian setelah waktu diketahui' });
  if (b.wajib_notifikasi === false && !b.alasan_tanpa_notifikasi) throw ValidationError({ alasan_tanpa_notifikasi: 'Jelaskan mengapa notifikasi tidak wajib (mis. data terenkripsi kuat & kunci aman)' });
};
router.get('/insiden', insidenIzin, async (req, res) => {
  const status = typeof req.query.status === 'string' && /^[A-Z_]{3,20}$/.test(req.query.status) ? req.query.status : null;
  return ok(res, await query(`${SELECT_INSIDEN} ${status ? 'WHERE i.status = ?' : ''} ORDER BY i.id DESC LIMIT 300`, status ? [status] : []));
});
router.get('/insiden/:id', insidenIzin, async (req, res) => ok(res, await getInsiden(paramId(req))));
router.post('/insiden', requirePermission('pdp.insiden'), validate({ body: insidenSchema }), async (req, res) => {
  cekInsiden(req.body);
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'INS-PDP');
    const cols = [['no_insiden', no], ...kolomInsiden(req.body), ['created_by', req.user.id], ['updated_by', req.user.id]];
    const r = await query(`INSERT INTO pdp_insiden (${cols.map(([k]) => `\`${k}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map(([, v]) => v), conn);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'pdp_insiden', entitasId: id, data: { judul: req.body.judul, jenis: req.body.jenis, tingkat: req.body.tingkat } });
  emitTo('unit:KEAMANAN', 'pdp:insiden', { id, judul: req.body.judul, tingkat: req.body.tingkat });
  return created(res, await getInsiden(id));
});
router.patch('/insiden/:id', requirePermission('pdp.insiden'), validate({ body: partialUpdate(insidenSchema) }), async (req, res) => {
  const id = paramId(req);
  const lama = await getInsiden(id);
  if (['DITUTUP', 'BUKAN_INSIDEN'].includes(lama.status)) throw Conflict('Insiden sudah ditutup');
  cekInsiden({ ...lama, ...req.body });
  const cols = [...kolomInsiden(req.body), ['updated_by', req.user.id]];
  await query(`UPDATE pdp_insiden SET ${cols.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'pdp_insiden', entitasId: id, data: req.body });
  return ok(res, await getInsiden(id));
});
/** Kegagalan pelindungan data DIPASTIKAN → hitung mundur 3×24 jam notifikasi; atau dinyatakan bukan insiden. */
router.post(
  '/insiden/:id/pastikan',
  requirePermission('pdp.insiden'),
  validate({ body: z.object({ insiden: zx.bool(), waktu_dipastikan: zx.datetimeLalu().optional(), catatan: zx.optStr(1000) }) }),
  async (req, res) => {
    const id = paramId(req);
    const i = await getInsiden(id);
    if (i.status !== 'INVESTIGASI') throw Conflict('Insiden sudah dipastikan / ditutup');
    if (req.body.insiden) {
      const w = req.body.waktu_dipastikan ?? svc.tambahJam(new Date(), 0);
      await query("UPDATE pdp_insiden SET status = 'DIPASTIKAN', waktu_dipastikan = ?, tenggat_notifikasi_at = ?, updated_by = ? WHERE id = ?", [w, svc.tambahJam(w, svc.JAM_NOTIFIKASI_INSIDEN), req.user.id, id]);
    } else {
      if (!req.body.catatan) throw ValidationError({ catatan: 'Jelaskan dasar kesimpulan bukan insiden' });
      await query("UPDATE pdp_insiden SET status = 'BUKAN_INSIDEN', pelajaran = CONCAT_WS('\\n', pelajaran, ?), ditutup_at = NOW(), updated_by = ? WHERE id = ?", [req.body.catatan, req.user.id, id]);
    }
    await audit(req, { aksi: 'UPDATE', entitas: 'pdp_insiden', entitasId: id, data: req.body });
    return ok(res, await getInsiden(id));
  },
);
router.post(
  '/insiden/:id/notifikasi',
  requirePermission('pdp.insiden'),
  validate({ body: z.object({ tujuan: z.enum(['SUBJEK', 'LEMBAGA', 'BSSN']), waktu: zx.datetimeLalu(), cara: zx.optStr(255), referensi: zx.optStr(120) }) }),
  async (req, res) => {
    const id = paramId(req);
    const i = await getInsiden(id);
    if (!['DIPASTIKAN', 'DITANGANI'].includes(i.status)) throw Conflict('Notifikasi dicatat setelah insiden dipastikan');
    const b = req.body;
    if (b.tujuan === 'SUBJEK') await query("UPDATE pdp_insiden SET notif_subjek_at = ?, notif_subjek_cara = ?, status = 'DITANGANI', updated_by = ? WHERE id = ?", [b.waktu, b.cara ?? null, req.user.id, id]);
    else if (b.tujuan === 'LEMBAGA') await query("UPDATE pdp_insiden SET notif_lembaga_at = ?, notif_lembaga_ref = ?, status = 'DITANGANI', updated_by = ? WHERE id = ?", [b.waktu, b.referensi ?? null, req.user.id, id]);
    else await query('UPDATE pdp_insiden SET lapor_bssn_at = ?, updated_by = ? WHERE id = ?', [b.waktu, req.user.id, id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'pdp_insiden', entitasId: id, data: { notifikasi: b } });
    return ok(res, await getInsiden(id));
  },
);
router.post('/insiden/:id/tutup', requirePermission('pdp.insiden'), validate({ body: z.object({ pelajaran: zx.str(10000, 'Pelajaran / tindak lanjut wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const i = await getInsiden(id);
  if (!['DIPASTIKAN', 'DITANGANI'].includes(i.status)) throw Conflict('Insiden belum dipastikan atau sudah ditutup');
  if (i.wajib_notifikasi && (!i.notif_subjek_at || !i.notif_lembaga_at)) throw Conflict('Notifikasi ke subjek data dan lembaga wajib dicatat sebelum insiden ditutup');
  await query("UPDATE pdp_insiden SET status = 'DITUTUP', pelajaran = ?, ditutup_at = NOW(), updated_by = ? WHERE id = ?", [req.body.pelajaran, req.user.id, id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'pdp_insiden', entitasId: id, data: { status: 'DITUTUP' } });
  return ok(res, await getInsiden(id));
});

// =============================================================================
// PERMINTAAN SUBJEK DATA & PELEPASAN INFORMASI (SALINAN RM)
// =============================================================================
const SELECT_REQ = `SELECT q.*, p.no_rm, p.nama AS pasien_nama, DATE_FORMAT(p.tanggal_lahir, '%Y-%m-%d') AS pasien_tanggal_lahir,
    pic.nama AS pic_nama, vf.nama AS verifikator_nama, sl.nama AS penyelesai_nama
  FROM pdp_permintaan q LEFT JOIN pasien p ON p.id = q.pasien_id LEFT JOIN pengguna pic ON pic.id = q.pic_id
  LEFT JOIN pengguna vf ON vf.id = q.terverifikasi_by LEFT JOIN pengguna sl ON sl.id = q.selesai_by`;

/** Samarkan identitas pemohon bagi yang tidak berhak data lengkap. */
const samarkanReq = (row, user) => {
  if (!row) return row;
  const out = maskPribadi({ ...row, no_hp: row.pemohon_hp, email: row.pemohon_email }, user);
  out.pemohon_hp = out.no_hp;
  out.pemohon_email = out.email;
  delete out.no_hp;
  delete out.email;
  if (!hasPermission(user.izin, 'akses.lihat_lengkap')) out.pemohon_identitas_no = row.pemohon_identitas_no ? maskDigits(row.pemohon_identitas_no, 2, 3) : null;
  return out;
};
const tambahSla = async (rows) => {
  const cfg = await svc.pengaturanPdp();
  const now = new Date();
  return rows.map((r) => ({ ...r, sla: svc.statusSla(r, now, cfg.ambang_eskalasi_persen) }));
};

async function getPermintaan(id, req) {
  const r = await queryOne(`${SELECT_REQ} WHERE q.id = ?`, [id]);
  if (!r) throw NotFound('Permintaan');
  // KEAMANAN: tiket yang menyangkut pasien rahasia mengikuti aturan akses pasien (BTG) & tercatat di log akses RM.
  if (r.pasien_id) await assertAksesPasien(req.user, r.pasien_id, { req, sumber: 'Permintaan subjek data' });
  const [log, rilis, consent] = await Promise.all([
    query('SELECT l.id, l.aksi, l.catatan, l.created_at, u.nama AS pengguna_nama FROM pdp_permintaan_log l LEFT JOIN pengguna u ON u.id = l.pengguna_id WHERE l.permintaan_id = ? ORDER BY l.id', [id]),
    queryOne('SELECT r.*, a.nama AS disiapkan_nama, b.nama AS disetujui_nama FROM pdp_rilis r LEFT JOIN pengguna a ON a.id = r.disiapkan_by LEFT JOIN pengguna b ON b.id = r.disetujui_by WHERE r.permintaan_id = ?', [id]),
    r.consent_id ? queryOne('SELECT c.id, c.judul, c.jenis, c.status, c.ditandatangani_at, c.data FROM consent c WHERE c.id = ?', [r.consent_id]) : null,
  ]);
  if (rilis) rilis.serah = await query('SELECT s.*, u.nama AS petugas_nama FROM pdp_rilis_serah s LEFT JOIN pengguna u ON u.id = s.petugas_id WHERE s.rilis_id = ? ORDER BY s.id', [rilis.id]);
  const [withSla] = await tambahSla([r]);
  return { ...samarkanReq(withSla, req.user), log, rilis, consent };
}

router.get(
  '/permintaan',
  reqLihat,
  validate({
    query: z.object({
      status: z.string().regex(/^[A-Z_,]*$/).optional(),
      jenis: z.enum(svc.JENIS_PERMINTAAN).optional(),
      q: z.string().trim().max(60).optional(),
      terbuka: zx.bool().optional(),
      lewat: zx.bool().optional(),
    }),
  }),
  async (req, res) => {
    const { status, jenis, q, terbuka, lewat } = req.validQuery;
    const where = ['1=1'];
    const p = [];
    if (status) where.push('q.status IN (?)'), p.push(status.split(',').filter(Boolean));
    if (jenis) where.push('q.jenis = ?'), p.push(jenis);
    if (terbuka) where.push("q.status NOT IN ('SELESAI','DITOLAK','DIBATALKAN')");
    if (lewat) where.push("q.eskalasi_level = 2 AND q.status NOT IN ('SELESAI','DITOLAK','DIBATALKAN')");
    if (q) where.push('(q.no_tiket LIKE ? OR q.pemohon_nama LIKE ? OR p.no_rm = ? OR p.nama LIKE ?)'), p.push(likeParam(q), likeParam(q), q, likeParam(q));
    const rows = await query(`${SELECT_REQ} WHERE ${where.join(' AND ')} ORDER BY (q.status IN ('SELESAI','DITOLAK','DIBATALKAN')), COALESCE(q.tenggat_at, q.tenggat_verifikasi_at) ASC, q.id DESC LIMIT 300`, p);
    return ok(res, (await tambahSla(rows)).map((r) => samarkanReq(r, req.user)));
  },
);

const permintaanSchema = z.object({
  jenis: z.enum(svc.JENIS_PERMINTAAN, { error: 'Pilih jenis permintaan' }),
  sumber: z.enum(['LOKET', 'PORTAL', 'EMAIL', 'SURAT', 'TELEPON']).default('LOKET'),
  pasien_id: zx.optId(),
  pemohon_nama: zx.str(150, 'Nama pemohon wajib diisi'),
  pemohon_hubungan: z.enum(Object.keys(svc.OTORISASI_SAH)).default('DIRI_SENDIRI'),
  pemohon_identitas_jenis: z.enum(['KTP', 'PASPOR', 'KITAS', 'SIM', 'LAINNYA']).optional().nullable(),
  pemohon_identitas_no: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[A-Za-z0-9.\- ]{4,40}$/, 'Nomor identitas tidak valid').nullable().optional()),
  pemohon_hp: zx.telepon(),
  pemohon_email: zx.email(),
  uraian: zx.str(2000, 'Uraian permintaan wajib diisi'),
  rincian: z.record(z.string(), z.unknown()).optional().nullable(),
  diterima_at: zx.datetimeLalu().optional(),
  pic_id: zx.optId(),
});
router.post('/permintaan', reqKelola, validate({ body: permintaanSchema }), async (req, res) => {
  if (req.body.pasien_id) await assertAksesPasien(req.user, req.body.pasien_id, { req, aksi: 'TULIS', sumber: 'Permintaan subjek data' });
  if (['SALINAN_RM', 'KOREKSI', 'PENGHAPUSAN'].includes(req.body.jenis) && !req.body.pasien_id) throw ValidationError({ pasien_id: 'Pilih pasien yang datanya diminta' });
  const id = await buatPermintaan(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'pdp_permintaan', entitasId: id, data: { jenis: req.body.jenis, pasien_id: req.body.pasien_id, sumber: req.body.sumber } });
  return created(res, await getPermintaan(id, req));
});
router.get('/permintaan/:id', reqLihat, async (req, res) => ok(res, await getPermintaan(paramId(req), req)));

/** Verifikasi identitas pemohon & otorisasi → jam layanan (SLA) mulai berjalan. */
router.post(
  '/permintaan/:id/verifikasi',
  reqKelola,
  validate({
    body: z.object({
      metode_verifikasi: zx.str(255, 'Jelaskan cara verifikasi (mis. KTP asli dicocokkan, OTP portal)'),
      otorisasi: z.enum(['TIDAK_PERLU', 'SURAT_KUASA', 'PERSETUJUAN_UMUM', 'PENETAPAN_PENGADILAN', 'PERMINTAAN_RESMI_APH', 'PERSETUJUAN_PASIEN_PENJAMIN', 'DOKUMEN_AHLI_WARIS']),
      consent_id: zx.optId(),
      pemohon_identitas_jenis: z.enum(['KTP', 'PASPOR', 'KITAS', 'SIM', 'LAINNYA']).optional(),
      pemohon_identitas_no: z.string().trim().regex(/^[A-Za-z0-9.\- ]{4,40}$/, 'Nomor identitas tidak valid').optional(),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const r = await queryOne('SELECT * FROM pdp_permintaan WHERE id = ?', [id]);
    if (!r) throw NotFound('Permintaan');
    svc.assertTransisi(r.status, 'DIVERIFIKASI');
    const b = req.body;
    const galat = svc.cekOtorisasi({ hubungan: r.pemohon_hubungan, otorisasi: b.otorisasi, umurPasien: await svc.umurPasien(r.pasien_id) });
    if (galat) throw ValidationError({ otorisasi: galat });
    if (b.otorisasi === 'PERSETUJUAN_UMUM' || b.otorisasi === 'PERSETUJUAN_PASIEN_PENJAMIN') {
      if (!b.consent_id) throw ValidationError({ consent_id: 'Pilih dokumen persetujuan pasien yang menjadi dasar' });
      const c = await queryOne("SELECT id, pasien_id, status, keputusan FROM consent WHERE id = ?", [b.consent_id]);
      if (!c || Number(c.pasien_id) !== Number(r.pasien_id)) throw ValidationError({ consent_id: 'Persetujuan bukan milik pasien ini' });
      if (c.status !== 'DITANDATANGANI' || c.keputusan !== 'SETUJU') throw ValidationError({ consent_id: 'Persetujuan belum ditandatangani / berisi penolakan' });
    }
    const cfg = await svc.pengaturanPdp();
    const sla = Number(cfg.sla_jam?.[r.jenis] ?? 72);
    // Jam layanan dimulai saat verifikasi selesai (PP 33/2026: "sejak diterima & diverifikasi").
    await transaction(async (conn) => {
      await query(
        `UPDATE pdp_permintaan SET status = 'DIVERIFIKASI', terverifikasi_at = NOW(), terverifikasi_by = ?, metode_verifikasi = ?, otorisasi = ?, consent_id = ?,
                sla_jam = ?, tenggat_at = NOW() + INTERVAL ? HOUR, eskalasi_level = 0, eskalasi_at = NULL,
                pemohon_identitas_jenis = COALESCE(?, pemohon_identitas_jenis), pemohon_identitas_no = COALESCE(?, pemohon_identitas_no)
          WHERE id = ?`,
        [req.user.id, b.metode_verifikasi, b.otorisasi, b.consent_id ?? null, sla, sla, b.pemohon_identitas_jenis ?? null, b.pemohon_identitas_no ?? null, id],
        conn,
      );
      await svc.logPermintaan(id, 'DIVERIFIKASI', `${b.metode_verifikasi} · otorisasi ${b.otorisasi} · SLA ${sla} jam`, req.user.id, conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'pdp_permintaan', entitasId: id, data: { status: 'DIVERIFIKASI', otorisasi: b.otorisasi, consent_id: b.consent_id } });
    return ok(res, await getPermintaan(id, req));
  },
);

router.post(
  '/permintaan/:id/status',
  reqKelola,
  validate({ body: z.object({ status: z.enum(['DIPROSES', 'MENUNGGU_PEMOHON', 'DIBATALKAN']), catatan: zx.optStr(1000), pic_id: zx.optId() }) }),
  async (req, res) => {
    const id = paramId(req);
    const r = await queryOne('SELECT status FROM pdp_permintaan WHERE id = ?', [id]);
    if (!r) throw NotFound('Permintaan');
    svc.assertTransisi(r.status, req.body.status);
    if (['MENUNGGU_PEMOHON', 'DIBATALKAN'].includes(req.body.status) && !req.body.catatan) throw ValidationError({ catatan: 'Catatan wajib diisi' });
    await transaction(async (conn) => {
      await query('UPDATE pdp_permintaan SET status = ?, pic_id = COALESCE(?, pic_id) WHERE id = ?', [req.body.status, req.body.pic_id ?? null, id], conn);
      await svc.logPermintaan(id, req.body.status, req.body.catatan, req.user.id, conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'pdp_permintaan', entitasId: id, data: req.body });
    return ok(res, await getPermintaan(id, req));
  },
);

router.get('/permintaan/:id/retensi', reqLihat, async (req, res) => {
  const r = await queryOne('SELECT pasien_id FROM pdp_permintaan WHERE id = ?', [paramId(req)]);
  if (!r) throw NotFound('Permintaan');
  if (!r.pasien_id) return ok(res, { kunjungan_terakhir: null, boleh_hapus_rm: true, tanggal_boleh: null, alasan: 'Permintaan tidak terkait data pasien.' });
  return ok(res, await svc.retensiPasien(r.pasien_id));
});

/**
 * Selesaikan / tolak tiket. Aturan:
 *  - PENGHAPUSAN: keputusan DIPENUHI hanya bila masa retensi RM sudah lewat; sebelum itu hanya
 *    DIPENUHI_SEBAGIAN (data non-RM dihapus otomatis: izin WA/email & sesi portal) atau DITOLAK_RETENSI.
 *  - PENARIKAN_PERSETUJUAN / PEMBATASAN atas notifikasi: izin WA/email dimatikan otomatis bila dicentang.
 *  - SALINAN_RM: wajib sudah diserahkan (lihat /serah) sebelum DIPENUHI.
 */
router.post(
  '/permintaan/:id/selesaikan',
  reqKelola,
  validate({
    body: z.object({
      keputusan: z.enum(['DIPENUHI', 'DIPENUHI_SEBAGIAN', 'DITOLAK_RETENSI', 'DITOLAK_LAIN']),
      hasil: zx.str(2000, 'Uraikan hasil / jawaban ke pemohon'),
      dasar_penolakan: zx.optStr(500),
      hapus_data_non_rm: zx.bool().default(false),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const r = await queryOne('SELECT q.*, (SELECT COUNT(*) FROM pdp_rilis_serah s JOIN pdp_rilis rl ON rl.id = s.rilis_id WHERE rl.permintaan_id = q.id) AS jumlah_serah FROM pdp_permintaan q WHERE q.id = ?', [id]);
    if (!r) throw NotFound('Permintaan');
    const b = req.body;
    const ditolak = b.keputusan.startsWith('DITOLAK');
    svc.assertTransisi(r.status, ditolak ? 'DITOLAK' : 'SELESAI');
    if (!r.terverifikasi_at && !ditolak) throw Conflict('Verifikasi identitas & otorisasi pemohon dahulu');
    if (ditolak && !b.dasar_penolakan) throw ValidationError({ dasar_penolakan: 'Dasar penolakan wajib dicantumkan' });
    if (r.jenis === 'SALINAN_RM' && !ditolak && !Number(r.jumlah_serah)) throw Conflict('Salinan RM belum diserahkan — catat penyerahan terlebih dahulu');
    if (r.jenis === 'PENGHAPUSAN' && r.pasien_id) {
      const ret = await svc.retensiPasien(r.pasien_id);
      if (b.keputusan === 'DIPENUHI' && !ret.boleh_hapus_rm) throw Conflict(`Tidak dapat dipenuhi seluruhnya: ${ret.alasan}`);
    }
    if (b.keputusan === 'DITOLAK_RETENSI' && r.jenis !== 'PENGHAPUSAN') throw ValidationError({ keputusan: 'Penolakan karena retensi hanya untuk permintaan penghapusan' });
    const tindakan = [];
    await transaction(async (conn) => {
      if (b.hapus_data_non_rm && r.pasien_id && ['PENGHAPUSAN', 'PENARIKAN_PERSETUJUAN', 'PEMBATASAN', 'KEBERATAN'].includes(r.jenis) && !ditolak) {
        await query('INSERT INTO pasien_notifikasi (pasien_id, izin_wa, izin_email, updated_by) VALUES (?, 0, 0, ?) ON DUPLICATE KEY UPDATE izin_wa = 0, izin_email = 0, updated_by = VALUES(updated_by)', [r.pasien_id, req.user.id], conn);
        tindakan.push('izin notifikasi WA/email dinonaktifkan');
        if (r.jenis === 'PENGHAPUSAN') {
          const s = await query('UPDATE portal_sesi SET revoked_at = NOW() WHERE pasien_id = ? AND revoked_at IS NULL', [r.pasien_id], conn);
          tindakan.push(`${s.affectedRows} sesi portal dicabut`);
        }
      }
      await query(
        'UPDATE pdp_permintaan SET status = ?, keputusan = ?, hasil = ?, dasar_penolakan = ?, selesai_at = NOW(), selesai_by = ? WHERE id = ?',
        [ditolak ? 'DITOLAK' : 'SELESAI', b.keputusan, b.hasil, b.dasar_penolakan ?? null, req.user.id, id],
        conn,
      );
      await svc.logPermintaan(id, ditolak ? 'DITOLAK' : 'SELESAI', `${b.keputusan}${tindakan.length ? ` · ${tindakan.join(', ')}` : ''}`, req.user.id, conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'pdp_permintaan', entitasId: id, data: { keputusan: b.keputusan, tindakan } });
    return ok(res, await getPermintaan(id, req));
  },
);

// ---- Pelepasan informasi (salinan RM) ------------------------------------------------
const JENIS_DOKUMEN_RM = ['RESUME_MEDIS', 'RINGKASAN_PULANG', 'HASIL_LAB', 'HASIL_RADIOLOGI', 'CPPT', 'LAPORAN_OPERASI', 'RESEP', 'SURAT_KETERANGAN', 'CONSENT', 'LAINNYA'];
const rilisSchema = z.object({
  dokumen: z.array(z.object({ jenis: z.enum(JENIS_DOKUMEN_RM), kunjungan_id: zx.optId(), keterangan: zx.optStr(255) })).min(1, 'Pilih minimal satu dokumen').max(100),
  periode_dari: zx.optDate(),
  periode_sampai: zx.optDate(),
  redaksi: zx.optStr(1000),
  watermark: z.string().trim().min(3).max(120).default('SALINAN'),
  jumlah_halaman: zx.optNum(z.number().int().min(1).max(5000)),
  biaya_lunas: zx.bool().default(false),
  no_kuitansi: zx.optStr(40),
});
async function reqUntukRilis(id) {
  const r = await queryOne('SELECT * FROM pdp_permintaan WHERE id = ?', [id]);
  if (!r) throw NotFound('Permintaan');
  if (!['SALINAN_RM', 'AKSES'].includes(r.jenis)) throw BadRequest('Pelepasan informasi hanya untuk permintaan salinan RM / akses');
  if (!r.terverifikasi_at) throw Conflict('Verifikasi identitas & otorisasi pemohon dahulu');
  if (['SELESAI', 'DITOLAK', 'DIBATALKAN'].includes(r.status)) throw Conflict(`Permintaan sudah ${r.status}`);
  return r;
}
router.put('/permintaan/:id/rilis', reqKelola, validate({ body: rilisSchema }), async (req, res) => {
  const id = paramId(req);
  const r = await reqUntukRilis(id);
  const b = req.body;
  if (b.periode_dari && b.periode_sampai && b.periode_sampai < b.periode_dari) throw ValidationError({ periode_sampai: 'Periode sampai sebelum periode dari' });
  // Kunjungan yang dirujuk harus milik pasien tiket ini (cegah salah pasien / IDOR).
  const kids = [...new Set(b.dokumen.map((d) => d.kunjungan_id).filter(Boolean))];
  if (kids.length) {
    const own = await query('SELECT id FROM kunjungan WHERE id IN (?) AND pasien_id = ?', [kids, r.pasien_id ?? 0]);
    if (own.length !== kids.length) throw ValidationError({ dokumen: 'Ada kunjungan yang bukan milik pasien ini' });
  }
  const cfg = await svc.pengaturanPdp();
  const biaya = svc.hitungBiayaSalinan(b.dokumen.length, cfg);
  await transaction(async (conn) => {
    const ada = await queryOne('SELECT id, status FROM pdp_rilis WHERE permintaan_id = ? FOR UPDATE', [id], conn);
    if (ada && ada.status !== 'DISIAPKAN') throw Conflict('Salinan sudah disetujui — perubahan tidak diizinkan');
    const v = [JSON.stringify(b.dokumen), b.periode_dari ?? null, b.periode_sampai ?? null, b.redaksi ?? null, b.watermark, b.jumlah_halaman ?? null, biaya, b.biaya_lunas || biaya === 0 ? 1 : 0, b.no_kuitansi ?? null, req.user.id];
    if (ada) await query('UPDATE pdp_rilis SET dokumen = ?, periode_dari = ?, periode_sampai = ?, redaksi = ?, watermark = ?, jumlah_halaman = ?, biaya = ?, biaya_lunas = ?, no_kuitansi = ?, disiapkan_by = ?, disiapkan_at = NOW() WHERE id = ?', [...v, ada.id], conn);
    else await query('INSERT INTO pdp_rilis (dokumen, periode_dari, periode_sampai, redaksi, watermark, jumlah_halaman, biaya, biaya_lunas, no_kuitansi, disiapkan_by, disiapkan_at, permintaan_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)', [...v, id], conn);
    if (r.status === 'DIVERIFIKASI') await query("UPDATE pdp_permintaan SET status = 'DIPROSES' WHERE id = ?", [id], conn);
    await svc.logPermintaan(id, 'RILIS_DISIAPKAN', `${b.dokumen.length} dokumen${biaya ? ` · biaya Rp ${biaya.toLocaleString('id-ID')}` : ''}${b.redaksi ? ' · ada redaksi' : ''}`, req.user.id, conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'pdp_rilis', entitasId: id, data: { dokumen: b.dokumen.length, redaksi: Boolean(b.redaksi), biaya } });
  return ok(res, await getPermintaan(id, req));
});
/** Persetujuan pelepasan oleh pejabat berwenang (bukan penyiap) — pemisahan tugas. */
router.post('/permintaan/:id/rilis/setujui', requirePermission('permintaan_data.setujui'), validate({ body: z.object({ catatan: zx.optStr(500) }) }), async (req, res) => {
  const id = paramId(req);
  await reqUntukRilis(id);
  const rl = await queryOne('SELECT * FROM pdp_rilis WHERE permintaan_id = ?', [id]);
  if (!rl) throw Conflict('Salinan belum disiapkan');
  if (rl.status !== 'DISIAPKAN') throw Conflict('Salinan sudah disetujui');
  if (Number(rl.disiapkan_by) === req.user.id) throw Forbidden('Pelepasan informasi tidak boleh disetujui oleh penyiapnya sendiri');
  if (Number(rl.biaya) > 0 && !rl.biaya_lunas) throw Conflict('Biaya salinan belum lunas');
  await transaction(async (conn) => {
    await query("UPDATE pdp_rilis SET status = 'DISETUJUI', disetujui_by = ?, disetujui_at = NOW(), catatan_persetujuan = ? WHERE id = ?", [req.user.id, req.body.catatan ?? null, rl.id], conn);
    await svc.logPermintaan(id, 'RILIS_DISETUJUI', req.body.catatan, req.user.id, conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'pdp_rilis', entitasId: id, data: { status: 'DISETUJUI' } });
  return ok(res, await getPermintaan(id, req));
});
router.post(
  '/permintaan/:id/serah',
  requirePermission('permintaan_data.serahkan'),
  validate({
    body: z.object({
      metode: z.enum(['AMBIL_LANGSUNG', 'EMAIL_TERENKRIPSI', 'PORTAL', 'POS_TERCATAT', 'KURIR']),
      penerima_nama: zx.str(150, 'Nama penerima wajib diisi'),
      penerima_hubungan: zx.optStr(60),
      penerima_identitas_no: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[A-Za-z0-9.\- ]{4,40}$/, 'Nomor identitas tidak valid').nullable().optional()),
      diserahkan_at: zx.datetimeLalu().optional(),
      hash_berkas: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^[a-f0-9]{64}$/i, 'SHA-256 64 karakter heksadesimal').nullable().optional()),
      no_resi: zx.optStr(60),
      catatan: zx.optStr(500),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    await reqUntukRilis(id);
    const rl = await queryOne('SELECT id, status FROM pdp_rilis WHERE permintaan_id = ?', [id]);
    if (!rl || rl.status === 'DISIAPKAN') throw Conflict('Salinan belum disetujui untuk dilepas');
    const b = req.body;
    if (b.metode === 'AMBIL_LANGSUNG' && !b.penerima_identitas_no) throw ValidationError({ penerima_identitas_no: 'Nomor identitas penerima wajib dicatat saat diambil langsung' });
    if (['POS_TERCATAT', 'KURIR'].includes(b.metode) && !b.no_resi) throw ValidationError({ no_resi: 'Nomor resi wajib dicatat' });
    await transaction(async (conn) => {
      await query(
        'INSERT INTO pdp_rilis_serah (rilis_id, metode, penerima_nama, penerima_hubungan, penerima_identitas_no, diserahkan_at, hash_berkas, no_resi, catatan, petugas_id) VALUES (?, ?, ?, ?, ?, COALESCE(?, NOW()), ?, ?, ?, ?)',
        [rl.id, b.metode, b.penerima_nama, b.penerima_hubungan ?? null, b.penerima_identitas_no ?? null, b.diserahkan_at ?? null, b.hash_berkas?.toLowerCase() ?? null, b.no_resi ?? null, b.catatan ?? null, req.user.id],
        conn,
      );
      await query("UPDATE pdp_rilis SET status = 'DISERAHKAN' WHERE id = ?", [rl.id], conn);
      await svc.logPermintaan(id, 'DISERAHKAN', `${b.metode} → ${b.penerima_nama}`, req.user.id, conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'pdp_rilis', entitasId: id, data: { serah: { ...b, penerima_identitas_no: b.penerima_identitas_no ? '***' : null } } });
    return ok(res, await getPermintaan(id, req));
  },
);

// ---- Bantuan formulir ---------------------------------------------------------------
router.get('/pasien-cari', reqKelola, validate({ query: z.object({ q: z.string().trim().min(2).max(60) }) }), async (req, res) => {
  const q = req.validQuery.q;
  const rows = await query(
    `SELECT id, no_rm, nama, DATE_FORMAT(tanggal_lahir, '%Y-%m-%d') AS tanggal_lahir, jenis_kelamin, nik, is_rahasia FROM pasien
      WHERE deleted_at IS NULL AND (no_rm = ? OR nik = ? OR nama LIKE ?) ORDER BY nama LIMIT 20`,
    [q, q, likeParam(q.toUpperCase())],
  );
  return ok(res, maskPribadi(rows, req.user).map((r) => ({ ...r, value: r.id, label: `${r.no_rm} — ${r.nama}${r.tanggal_lahir ? ` (${r.tanggal_lahir})` : ''}` })));
});
router.get('/pasien/:id/consent', reqLihat, async (req, res) => {
  const pid = paramId(req);
  await assertAksesPasien(req.user, pid, { req, sumber: 'Permintaan subjek data — consent' });
  const rows = await query(
    `SELECT c.id, c.judul, c.jenis, c.status, c.keputusan, c.ditandatangani_at, JSON_UNQUOTE(JSON_EXTRACT(c.data, '$.pihak_informasi')) AS pihak_informasi
       FROM consent c WHERE c.pasien_id = ? AND c.status = 'DITANDATANGANI' ORDER BY c.ditandatangani_at DESC LIMIT 50`,
    [pid],
  );
  return ok(res, rows);
});
router.get('/pasien/:id/kunjungan', reqKelola, async (req, res) => {
  const pid = paramId(req);
  await assertAksesPasien(req.user, pid, { req, sumber: 'Pelepasan informasi — daftar kunjungan' });
  return ok(
    res,
    await query(
      `SELECT k.id, k.no_registrasi, k.jenis, k.waktu_daftar, k.waktu_selesai, u.nama AS unit_nama FROM kunjungan k JOIN unit u ON u.id = k.unit_id
        WHERE k.pasien_id = ? AND k.status <> 'BATAL' ORDER BY k.waktu_daftar DESC LIMIT 100`,
      [pid],
    ),
  );
});

// Pemeriksa eskalasi tiket berkala (idempoten) — ber-kunci lintas instans (core/pekerja.js, N2-32)
// agar notifikasi realtime eskalasi tidak terkirim ganda dari beberapa instans.
if (process.env.NODE_ENV !== 'test') {
  jadwalkanPekerja('pdp-eskalasi', 10 * 60_000, async () => {
    const naik = await svc.jalankanEskalasi();
    naik.forEach((x) => emitTo('unit:KEAMANAN', 'pdp:eskalasi', x));
    return naik.length;
  });
}

export default { prefix: '/pelindungan-data', router };
