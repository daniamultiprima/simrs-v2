/**
 * APLICARES — pelaporan ketersediaan tempat tidur ke BPJS Kesehatan.
 *
 * Setiap "ruang Aplicares" = gabungan unit rawat inap × kelas lokal (tabel
 * bpjs_aplicares_ruang). Jumlah dihitung langsung dari tabel tempat_tidur:
 *   kapasitas = bed aktif yang tidak RUSAK, tersedia = bed KOSONG — hanya TT yang
 *   dialokasikan untuk peserta JKN (`tempat_tidur.alokasi_jkn = 1`, migrasi 630 / KRIS).
 *
 * Sinkron otomatis saat event 'bed.berubah' (pasien masuk/pindah/pulang, status bed),
 * dan bisa dijalankan manual dari menu Bridging BPJS → Aplicares.
 *
 * Endpoint BPJS (base_url integrasi BPJS_APLICARES):
 *   GET  /rest/ref/kelas
 *   GET  /rest/bed/read/{ppk}/{start}/{limit}
 *   POST /rest/bed/create/{ppk} · /rest/bed/update/{ppk} · /rest/bed/delete/{ppk}
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { NotFound, ValidationError } from '../../core/errors.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { onEvent } from '../../core/events.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { bpjsCall, loadConfig, seg } from './bpjs.client.js';
import { aplicaresBedBody } from './bpjs.payload.js';
import { partialUpdate } from '../../core/crud.js';

/** Kode PPK Aplicares (kosong = pakai kode PPK VClaim). */
async function ppkAplicares(c) {
  return c.kodePpk || (await getIntegrasi('BPJS_VCLAIM')).konfigurasi.kode_ppk;
}

/** Kode kelas Aplicares yang dikenal BPJS. */
export const KODE_KELAS_APLICARES = ['VVP', 'VIP', 'UTM', 'KL1', 'KL2', 'KL3', 'ICU', 'ICCU', 'NIC', 'PIC', 'IGD', 'UGD', 'SAL', 'HCU', 'ISO'];

/** Kode kelas Aplicares untuk unit rawat khusus (migrasi 630, P2-02). */
const KELAS_UNIT_KHUSUS = { NICU: 'NIC', PICU: 'PIC', HCU: 'HCU', ICCU: 'ICCU', ICU: 'ICU' };

/**
 * Saran kode kelas dari kode kelas lokal (bisa diubah manual). Unit intensif khusus
 * (NICU/PICU/HCU/ICCU/ICU) didahulukan. Kelas "KRIS" lama (kelas tarif ruang standar) → KL3.
 * Kapasitas/tersedia yang dikirim hanya TT dengan `alokasi_jkn = 1` (lihat hitungKetersediaan).
 */
export function saranKodeKelas(kelas, unitJenis = null) {
  if (unitJenis && KELAS_UNIT_KHUSUS[unitJenis]) return KELAS_UNIT_KHUSUS[unitJenis];
  const k = String(kelas?.kode ?? '').toUpperCase();
  if (k === 'VVIP') return 'VVP';
  if (k === 'VIP') return 'VIP';
  if (k === 'ICU') return 'ICU';
  if (kelas?.kode_bpjs === '1' || k === 'KELAS1') return 'KL1';
  if (kelas?.kode_bpjs === '2' || k === 'KELAS2') return 'KL2';
  if (kelas?.kode_bpjs === '3' || k === 'KELAS3' || k === 'KRIS') return 'KL3';
  return 'KL3';
}

/** Hitung ketersediaan bed per ruang Aplicares. Bila unitIds diberikan, hanya unit itu. */
export async function hitungKetersediaan(unitIds = null) {
  const filter = unitIds?.length ? 'AND r.unit_id IN (?)' : '';
  return query(
    `SELECT r.id, r.unit_id, r.kelas_id, r.kode_kelas, r.kode_ruang, r.nama_ruang, r.terdaftar,
            COUNT(CASE WHEN tt.aktif = 1 AND tt.alokasi_jkn = 1 AND tt.status <> 'RUSAK' THEN 1 END) AS kapasitas,
            COUNT(CASE WHEN tt.aktif = 1 AND tt.alokasi_jkn = 1 AND tt.status = 'KOSONG' THEN 1 END) AS tersedia
       FROM bpjs_aplicares_ruang r
       LEFT JOIN kamar k ON k.unit_id = r.unit_id AND k.kelas_id = r.kelas_id AND k.aktif = 1 AND k.deleted_at IS NULL
       LEFT JOIN tempat_tidur tt ON tt.kamar_id = k.id
      WHERE r.aktif = 1 ${filter}
      GROUP BY r.id`,
    unitIds?.length ? [unitIds] : [],
  );
}

const payloadRuang = aplicaresBedBody;

/** Kirim satu ruang (create bila belum terdaftar, lalu update). */
async function kirimRuang(r, ppk, penggunaId) {
  try {
    if (!r.terdaftar) {
      await bpjsCall('BPJS_APLICARES', { method: 'POST', path: `/rest/bed/create/${seg(ppk)}`, body: payloadRuang(r), penggunaId }).catch((e) => {
        if (!/sudah ada|sudah terdaftar|exist|duplicate/i.test(e.message)) throw e;
      });
      await query('UPDATE bpjs_aplicares_ruang SET terdaftar = 1 WHERE id = ?', [r.id]);
    }
    await bpjsCall('BPJS_APLICARES', { method: 'POST', path: `/rest/bed/update/${seg(ppk)}`, body: payloadRuang(r), penggunaId });
    await query("UPDATE bpjs_aplicares_ruang SET terakhir_sync = NOW(), status_sync = 'OK' WHERE id = ?", [r.id]);
    return { id: r.id, ok: true };
  } catch (err) {
    await query('UPDATE bpjs_aplicares_ruang SET terakhir_sync = NOW(), status_sync = ? WHERE id = ?', [`GAGAL: ${err.message}`.slice(0, 255), r.id]);
    return { id: r.id, ok: false, pesan: err.message };
  }
}

/** Sinkronkan semua (atau sebagian) ruang ke Aplicares. */
export async function syncAplicares(unitIds = null, penggunaId = null) {
  const cfg = await getIntegrasi('BPJS_APLICARES');
  if (!cfg.aktif) return { dilewati: true };
  const c = await loadConfig('BPJS_APLICARES');
  const ppk = await ppkAplicares(c);
  const rows = await hitungKetersediaan(unitIds);
  const hasil = [];
  for (const r of rows) hasil.push(await kirimRuang(r, ppk, penggunaId));
  return { total: rows.length, berhasil: hasil.filter((h) => h.ok).length, hasil };
}

export function registerAplicaresListener() {
  onEvent('bed.berubah', ({ unitIds }) => syncAplicares(unitIds));
}

// =============================================================================
// ROUTES  /api/v1/bpjs/aplicares
// =============================================================================
export const aplicaresRouter = Router();
const P = ['bpjs.aplicares', 'rawat_inap.kelola_bed'];

aplicaresRouter.get('/ruang', requirePermission(...P, 'bpjs.lihat'), async (_req, res) => {
  const rows = await hitungKetersediaan();
  const meta = await query('SELECT r.id, r.aktif, r.terakhir_sync, r.status_sync, u.nama AS unit_nama, k.nama AS kelas_nama FROM bpjs_aplicares_ruang r JOIN unit u ON u.id = r.unit_id JOIN kelas k ON k.id = r.kelas_id');
  const byId = Object.fromEntries(meta.map((m) => [m.id, m]));
  return ok(res, rows.map((r) => ({ ...r, ...byId[r.id] })));
});

/** Kandidat ruang: kombinasi unit RI × kelas yang punya kamar tetapi belum dipetakan. */
aplicaresRouter.get('/kandidat', requirePermission(...P), async (_req, res) => {
  const rows = await query(
    `SELECT DISTINCT k.unit_id, k.kelas_id, u.nama AS unit_nama, u.kode AS unit_kode, u.jenis AS unit_jenis, kl.nama AS kelas_nama, kl.kode AS kelas_kode, kl.kode_bpjs, kl.urutan
       FROM kamar k JOIN unit u ON u.id = k.unit_id JOIN kelas kl ON kl.id = k.kelas_id
      WHERE k.aktif = 1 AND k.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM bpjs_aplicares_ruang r WHERE r.unit_id = k.unit_id AND r.kelas_id = k.kelas_id)
      ORDER BY u.nama, kl.urutan`,
  );
  return ok(res, rows.map((r) => ({ ...r, saran_kode_kelas: saranKodeKelas({ kode: r.kelas_kode, kode_bpjs: r.kode_bpjs }, r.unit_jenis), saran_kode_ruang: `${r.unit_kode}-${r.kelas_kode}`.slice(0, 20) })));
});

const ruangSchema = z.object({
  unit_id: z.coerce.number().int().positive(),
  kelas_id: z.coerce.number().int().positive(),
  kode_kelas: z.enum(KODE_KELAS_APLICARES),
  kode_ruang: z.string().trim().min(1).max(20),
  nama_ruang: z.string().trim().min(1).max(100),
  aktif: z.boolean().default(true),
});
const parse = (schema, body) => {
  const r = schema.safeParse(body);
  if (!r.success) throw ValidationError(formatIssues(r.error.issues));
  return r.data;
};

aplicaresRouter.post('/ruang', requirePermission(...P), async (req, res) => {
  const d = parse(ruangSchema, req.body);
  const r = await query(
    'INSERT INTO bpjs_aplicares_ruang (unit_id, kelas_id, kode_kelas, kode_ruang, nama_ruang, aktif) VALUES (?, ?, ?, ?, ?, ?)',
    [d.unit_id, d.kelas_id, d.kode_kelas, d.kode_ruang, d.nama_ruang, d.aktif ? 1 : 0],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'aplicares_ruang', entitasId: r.insertId, data: d });
  return created(res, await queryOne('SELECT * FROM bpjs_aplicares_ruang WHERE id = ?', [r.insertId]));
});

aplicaresRouter.patch('/ruang/:id', requirePermission(...P), async (req, res) => {
  const id = paramId(req);
  const d = parse(partialUpdate(ruangSchema.pick({ kode_kelas: true, kode_ruang: true, nama_ruang: true, aktif: true })), req.body);
  const lama = await queryOne('SELECT * FROM bpjs_aplicares_ruang WHERE id = ?', [id]);
  if (!lama) throw NotFound('Ruang Aplicares');
  // Kode kelas/ruang adalah kunci ruang di Aplicares. Bila diganti setelah terdaftar, ruang lama
  // dihapus di BPJS dulu (agar tidak tertinggal dengan angka basi) lalu didaftarkan ulang saat sinkron.
  const gantiKunci = (d.kode_kelas && d.kode_kelas !== lama.kode_kelas) || (d.kode_ruang && d.kode_ruang !== lama.kode_ruang);
  if (lama.terdaftar && gantiKunci) {
    const cfg = await getIntegrasi('BPJS_APLICARES');
    if (cfg.aktif) {
      const c = await loadConfig('BPJS_APLICARES');
      await bpjsCall('BPJS_APLICARES', { method: 'POST', path: `/rest/bed/delete/${seg(await ppkAplicares(c))}`, body: { kodekelas: lama.kode_kelas, koderuang: lama.kode_ruang }, penggunaId: req.user.id });
    }
    d.terdaftar = false;
  }
  const entries = Object.entries(d).filter(([, v]) => v !== undefined);
  if (entries.length) await query(`UPDATE bpjs_aplicares_ruang SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => (typeof v === 'boolean' ? (v ? 1 : 0) : v)), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'aplicares_ruang', entitasId: id, data: d });
  return ok(res, await queryOne('SELECT * FROM bpjs_aplicares_ruang WHERE id = ?', [id]));
});

/** Hapus pemetaan (dan hapus ruang di Aplicares bila sudah terdaftar). */
aplicaresRouter.delete('/ruang/:id', requirePermission(...P), async (req, res) => {
  const r = await queryOne('SELECT * FROM bpjs_aplicares_ruang WHERE id = ?', [paramId(req)]);
  if (!r) throw NotFound('Ruang Aplicares');
  if (r.terdaftar) {
    const c = await loadConfig('BPJS_APLICARES');
    await bpjsCall('BPJS_APLICARES', { method: 'POST', path: `/rest/bed/delete/${seg(await ppkAplicares(c))}`, body: { kodekelas: r.kode_kelas, koderuang: r.kode_ruang }, penggunaId: req.user.id });
  }
  await query('DELETE FROM bpjs_aplicares_ruang WHERE id = ?', [r.id]);
  await audit(req, { aksi: 'DELETE', entitas: 'aplicares_ruang', entitasId: r.id });
  return ok(res, { id: r.id });
});

aplicaresRouter.post('/sync', requirePermission(...P), async (req, res) => ok(res, await syncAplicares(null, req.user.id)));

aplicaresRouter.get('/bpjs', requirePermission(...P, 'bpjs.lihat'), async (req, res) => {
  const c = await loadConfig('BPJS_APLICARES');
  const { response } = await bpjsCall('BPJS_APLICARES', { method: 'GET', path: `/rest/bed/read/${seg(await ppkAplicares(c))}/1/100`, penggunaId: req.user.id });
  return ok(res, response);
});

aplicaresRouter.get('/ref-kelas', requirePermission(...P), async (req, res) => {
  const { response } = await bpjsCall('BPJS_APLICARES', { method: 'GET', path: '/rest/ref/kelas', penggunaId: req.user.id });
  return ok(res, response);
});
