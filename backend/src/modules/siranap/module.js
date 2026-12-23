/**
 * SIRANAP (Kemenkes) — pelaporan KETERSEDIAAN TEMPAT TIDUR secara real-time.
 * /api/v1/siranap
 *
 *   GET    /siranap/ketersediaan      hitungan per ruang × kelas (pratinjau yang dikirim)
 *   GET    /siranap/mapping           pemetaan ruang × kelas → kode tipe TT SIRANAP
 *   PUT    /siranap/mapping           simpan pemetaan
 *   DELETE /siranap/mapping/:id
 *   GET    /siranap/referensi         referensi tipe tempat tidur dari SIRANAP
 *   POST   /siranap/sinkron           kirim sekarang (semua / per unit)
 *
 * Otomatis: setiap event 'bed.berubah' (admisi, pindah, pulang, ubah status bed)
 * → kirim ulang ruang terkait (di-debounce 5 detik agar tidak membanjiri server).
 *
 * KONVENSI API — "Petunjuk Teknis Integrasi Data RS Online Versi 3" (Kemenkes,
 * pembaruan 27-01-2026): https://sirs.kemkes.go.id/fo/downloads/bridging_rs_online_versi3_27012026.pdf
 *   Base URL  https://sirs.kemkes.go.id/fo/index.php
 *   Header    X-rs-id (kode RS), X-Timestamp (detik UNIX, UTC), X-pass (password
 *             bridging RS Online APA ADANYA — bukan MD5; MD5 hanya pada layanan
 *             SIRANAP lama yang sudah tidak dipakai), Content-Type: application/json
 *   GET  Referensi/tempat_tidur  → { tempat_tidur: [...] } (sumber id_tt)
 *   GET  Fasyankes               → { fasyankes: [ {id_t_tt, id_tt, ruang, ...} ] }
 *   POST Fasyankes               body: id_tt, ruang, jumlah_ruang, jumlah, terpakai,
 *                                terpakai_suspek, terpakai_konfirmasi, antrian, prepare, prepare_plan, covid
 *   PUT  Fasyankes               field sama + id_t_tt (baris yang diperbarui)
 * Respons SELALU HTTP 200 dengan { <resource>: [{ status, message }] } — galat
 * (mis. "Lengkapi parameter pada header", "Gagal Login") hanya terlihat dari message.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, NotFound, AppError } from '../../core/errors.js';
import { zx } from '../../core/crud.js';
import { onEvent } from '../../core/events.js';
import { getIntegrasi, logIntegrasi, registerTester, requireIntegrasi } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { SQL_JENIS_RAWAT } from '../rawat-inap/jenis-unit.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';

export const PATHS = {
  referensi: '/Referensi/tempat_tidur',
  ketersediaan: '/Fasyankes',
};
const KODE = 'SIRANAP';

function headers(cfg) {
  return {
    'X-rs-id': String(cfg.konfigurasi.kode_rs ?? ''),
    'X-Timestamp': String(Math.floor(Date.now() / 1000)),
    'X-pass': String(cfg.rahasia.password ?? ''),
    'Content-Type': 'application/json',
  };
}

async function siranapRequest(method, path, body, { cfg, penggunaId } = {}) {
  cfg = cfg ?? (await requireIntegrasi(KODE));
  const base = String(cfg.konfigurasi.base_url ?? '').replace(/\/$/, '');
  if (!base || !cfg.konfigurasi.kode_rs) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'URL & Kode RS SIRANAP belum diisi');
  const started = Date.now();
  let status = 0;
  let json = null;
  try {
    // redirect: 'error' — tolak pengalihan ke host lain (anti SSRF; header X-pass tidak boleh ikut terkirim).
    const res = await fetch(`${base}${path}`, { method, headers: headers(cfg), body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15_000) });
    status = res.status;
    const text = await res.text();
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { message: text.slice(0, 300) };
    }
  } catch (err) {
    await logIntegrasi({ kode: KODE, method, endpoint: path, statusHttp: 0, pesan: err.message, durasiMs: Date.now() - started, penggunaId });
    throw new AppError(502, 'SIRANAP_ERROR', `Tidak bisa terhubung ke SIRANAP: ${err.message}`);
  }
  const { pesan, galat } = bacaRespon(json);
  await logIntegrasi({ kode: KODE, method, endpoint: path, statusHttp: status, kodeRespon: status, pesan, durasiMs: Date.now() - started, request: body, response: json, penggunaId });
  if (status >= 300 || galat) throw new AppError(502, 'SIRANAP_ERROR', `SIRANAP menolak${status >= 300 ? ` (${status})` : ''}: ${pesan ?? 'tanpa pesan'}`);
  return json;
}

/**
 * Baca pesan & deteksi galat dari respons RS Online (fungsi murni, diuji di test).
 * RS Online membalas HTTP 200 juga untuk galat, mis.
 *   { fasyankes: [{ status: "200", message: "Lengkapi parameter pada header" }] }
 *   { fasyankes: [{ status: "200", message: "{\"status\":\"false\",\"response\":\"Gagal Login\"}" }] }
 */
export function bacaRespon(json) {
  const first = json && typeof json === 'object' ? Object.values(json).find((v) => Array.isArray(v) && v[0] && typeof v[0] === 'object' && 'message' in v[0])?.[0] : null;
  let pesan = first?.message ?? json?.message ?? null;
  let galat = false;
  if (typeof pesan === 'string' && pesan.trim().startsWith('{')) {
    try {
      const inner = JSON.parse(pesan);
      if (String(inner.status) === 'false') galat = true;
      pesan = inner.response ?? inner.message ?? pesan;
    } catch {
      /* biarkan teks apa adanya */
    }
  }
  if (first && (String(first.status) === 'false' || (first.status && !/^2\d\d$/.test(String(first.status))))) galat = true;
  if (typeof pesan === 'string' && /lengkapi|gagal|tidak valid|invalid|salah|unauthori[sz]ed|error/i.test(pesan)) galat = true;
  return { pesan: pesan == null ? null : String(pesan).slice(0, 300), galat };
}

registerTester(KODE, async (cfg) => {
  const json = await siranapRequest('GET', PATHS.referensi, undefined, { cfg });
  const n = json?.tempat_tidur?.length ?? json?.data?.length ?? 0;
  return { ok: true, pesan: `Terhubung — ${n} referensi tipe tempat tidur` };
});

/**
 * Hitung ketersediaan per ruang (unit) × kelas.
 *   jumlah_ruang = kamar aktif · jumlah = bed aktif · terpakai = TERISI
 *   prepare = DIBERSIHKAN (siap dipakai sebentar lagi) · antrian = DIPESAN
 * Bed RUSAK tidak dihitung sebagai tersedia namun tetap dihitung di "jumlah".
 */
export async function hitungKetersediaan(unitIds = null) {
  const where = [`u.jenis IN (${SQL_JENIS_RAWAT})`, 'u.aktif = 1', 'u.deleted_at IS NULL', 'km.aktif = 1', 'km.deleted_at IS NULL', 'tt.aktif = 1'];
  const params = [];
  if (unitIds?.length) {
    where.push('u.id IN (?)');
    params.push(unitIds);
  }
  const rows = await query(
    `SELECT u.id AS unit_id, u.nama AS unit_nama, u.jenis AS unit_jenis, kl.id AS kelas_id, kl.nama AS kelas_nama, kl.kode AS kelas_kode,
            SUM(km.kris_status = 'MEMENUHI') AS tt_kris, SUM(km.is_isolasi = 1) AS tt_isolasi,
            COUNT(DISTINCT km.id) AS jumlah_ruang, COUNT(tt.id) AS jumlah,
            SUM(tt.status = 'TERISI') AS terpakai, SUM(tt.status = 'DIBERSIHKAN') AS prepare,
            SUM(tt.status = 'DIPESAN') AS antrian, SUM(tt.status = 'KOSONG') AS kosong, SUM(tt.status = 'RUSAK') AS rusak,
            SUM(tt.status = 'TERISI' AND p.jenis_kelamin = 'L') AS terpakai_l, SUM(tt.status = 'TERISI' AND p.jenis_kelamin = 'P') AS terpakai_p,
            sm.id AS mapping_id, sm.id_tt, sm.ruang, sm.id_t_tt, sm.last_sent_at, sm.last_status, sm.aktif AS mapping_aktif
       FROM tempat_tidur tt
       JOIN kamar km ON km.id = tt.kamar_id
       JOIN unit u ON u.id = km.unit_id
       JOIN kelas kl ON kl.id = km.kelas_id
       LEFT JOIN kunjungan k ON k.id = tt.kunjungan_id
       LEFT JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN siranap_mapping sm ON sm.unit_id = u.id AND sm.kelas_id = kl.id
      WHERE ${where.join(' AND ')}
      GROUP BY u.id, u.nama, u.jenis, kl.id, kl.nama, kl.kode, sm.id, sm.id_tt, sm.ruang, sm.id_t_tt, sm.last_sent_at, sm.last_status, sm.aktif
      ORDER BY u.nama, kl.urutan`,
    params,
  );
  return rows.map((r) => {
    const n = (v) => Number(v ?? 0);
    return {
      ...r,
      jumlah_ruang: n(r.jumlah_ruang),
      jumlah: n(r.jumlah),
      terpakai: n(r.terpakai),
      prepare: n(r.prepare),
      antrian: n(r.antrian),
      kosong: n(r.kosong),
      rusak: n(r.rusak),
      terpakai_l: n(r.terpakai_l),
      terpakai_p: n(r.terpakai_p),
      tt_kris: n(r.tt_kris),
      tt_isolasi: n(r.tt_isolasi),
    };
  });
}

/**
 * Bentuk payload RS Online v3 dari satu baris ketersediaan (fungsi murni, diuji di test).
 * Nilai dikirim sebagai string sesuai contoh juknis (kecuali covid = 0).
 * Bed non-COVID: terpakai_suspek & terpakai_konfirmasi WAJIB 0.
 * Untuk PUT, `id_t_tt` (ID baris di RS Online) disertakan; `id_tt` tetap dikirim
 * karena contoh kode resmi juga mengirimkannya.
 */
export function toSiranapPayload(row) {
  const s = (v) => String(Number(v ?? 0));
  return {
    ...(row.id_t_tt ? { id_t_tt: String(row.id_t_tt) } : {}),
    id_tt: String(row.id_tt),
    ruang: String(row.ruang || `${row.unit_nama} ${row.kelas_nama}`).slice(0, 120),
    jumlah_ruang: s(row.jumlah_ruang),
    jumlah: s(row.jumlah),
    terpakai: s(row.terpakai),
    terpakai_suspek: '0',
    terpakai_konfirmasi: '0',
    antrian: s(row.antrian),
    prepare: s(row.prepare),
    prepare_plan: '0',
    covid: 0,
  };
}

/**
 * Saran tipe TT SIRANAP untuk satu ruang × kelas (fungsi murni, diuji di test).
 * Kode `id_tt` resmi berasal dari GET Referensi/tempat_tidur (berbeda antar-versi juknis), jadi
 * saran dicari dari NAMA referensi: jenis unit khusus (NICU/PICU/HCU/ICCU/ICU/perinatologi/jiwa/
 * bersalin) didahulukan, lalu kelas tarif (VVIP/VIP/Kelas I–III); ruang yang seluruh kamarnya
 * memenuhi KRIS mencari tipe "KRIS"/"Standar" bila referensi menyediakannya.
 * @param {{ unit_jenis?: string, kelas_kode?: string, jumlah?: number, tt_kris?: number }} row
 * @param {{ value: string, label: string }[]} referensi
 * @returns {string|null}
 */
export function saranIdTt(row, referensi) {
  const list = Array.isArray(referensi) ? referensi : [];
  const cari = (re, kecuali) => list.find((r) => re.test(String(r.label ?? '').replace(/^[^—]*—\s*/, '')) && !(kecuali && kecuali.test(String(r.label))))?.value ?? null;
  const pola = {
    NICU: [/\bnicu\b/i],
    PICU: [/\bpicu\b/i],
    HCU: [/\bhcu\b|high care/i],
    ICCU: [/\biccu\b|\bcvcu\b/i],
    ICU: [/\bicu\b.*tanpa ventilator|\bicu\b/i],
    PERINATOLOGI: [/perinatolog|neonat/i],
    JIWA: [/jiwa|psikiatri/i],
    VK: [/bersalin|\bvk\b/i],
  }[row.unit_jenis];
  for (const re of pola ?? []) {
    const hit = cari(re, row.unit_jenis === 'ICU' ? /nicu|picu|iccu/i : null);
    if (hit) return hit;
  }
  const kelas = String(row.kelas_kode ?? '').toUpperCase();
  if (kelas === 'KRIS' || (row.jumlah > 0 && Number(row.tt_kris) === Number(row.jumlah))) {
    const hit = cari(/\bkris\b|standar/i);
    if (hit) return hit;
  }
  const polaKelas = { VVIP: /^vvip/i, VIP: /^vip/i, KELAS1: /kelas\s*(i|1)\b(?!i)/i, KELAS2: /kelas\s*(ii|2)\b(?!i)/i, KELAS3: /kelas\s*(iii|3)\b/i, KRIS: /kelas\s*(iii|3)\b/i }[kelas];
  return polaKelas ? cari(polaKelas) : null;
}

/** Cari id_t_tt baris yang sudah ada di RS Online (cocok id_tt + nama ruang) agar tidak POST ganda. */
export function cariIdTtt(fasyankes, payload) {
  const rows = Array.isArray(fasyankes) ? fasyankes : [];
  const norm = (x) => String(x ?? '').trim().toLowerCase();
  const hit = rows.find((r) => String(r.id_tt) === payload.id_tt && norm(r.ruang) === norm(payload.ruang));
  return hit?.id_t_tt ? String(hit.id_t_tt) : null;
}

/**
 * Kirim ketersediaan ke SIRANAP untuk unit tertentu (atau semua).
 * Diserialkan (debounce event, jadwal 4 jam, & tombol manual bisa bersamaan): dua
 * sinkron paralel untuk ruang yang belum punya id_t_tt sama-sama melihat "belum ada"
 * lalu POST → baris ganda di RS Online.
 */
let antreanSinkron = Promise.resolve();
export function sinkron(unitIds = null, penggunaId) {
  const run = antreanSinkron.then(() => sinkronSekali(unitIds, penggunaId));
  antreanSinkron = run.catch(() => null);
  return run;
}

async function sinkronSekali(unitIds, penggunaId) {
  const cfg = await getIntegrasi(KODE);
  if (!cfg.aktif) return { dikirim: 0, dilewati: 0, pesan: 'SIRANAP belum aktif' };
  const rows = await hitungKetersediaan(unitIds);
  let dikirim = 0;
  let dilewati = 0;
  const galat = [];
  let daftar = null;
  for (const r of rows) {
    if (!r.mapping_id || !r.mapping_aktif || !r.id_tt) {
      dilewati++;
      continue;
    }
    try {
      let idTtt = r.id_t_tt ?? null;
      // Belum tahu id_t_tt → ambil daftar baris di RS Online dulu (hindari baris ganda).
      if (!idTtt) {
        daftar ??= (await siranapRequest('GET', PATHS.ketersediaan, undefined, { cfg, penggunaId }))?.fasyankes ?? [];
        idTtt = cariIdTtt(daftar, toSiranapPayload(r));
      }
      const payload = toSiranapPayload({ ...r, id_t_tt: idTtt });
      const json = await siranapRequest(idTtt ? 'PUT' : 'POST', PATHS.ketersediaan, payload, { cfg, penggunaId });
      let idBaru = idTtt ?? json?.fasyankes?.[0]?.id_t_tt ?? null;
      if (!idBaru) {
        daftar = (await siranapRequest('GET', PATHS.ketersediaan, undefined, { cfg, penggunaId }))?.fasyankes ?? [];
        idBaru = cariIdTtt(daftar, payload);
      }
      await query('UPDATE siranap_mapping SET id_t_tt = ?, last_payload = ?, last_sent_at = NOW(), last_status = ? WHERE id = ?', [
        idBaru,
        JSON.stringify(payload),
        'OK',
        r.mapping_id,
      ]);
      dikirim++;
    } catch (err) {
      galat.push(`${r.unit_nama} ${r.kelas_nama}: ${err.message}`);
      await query('UPDATE siranap_mapping SET last_status = ? WHERE id = ?', [`GAGAL: ${err.message}`.slice(0, 255), r.mapping_id]);
    }
  }
  return { dikirim, dilewati, galat };
}

// ---- Otomatis saat bed berubah (debounce per unit) --------------------------
const pending = new Set();
let debounce = null;
onEvent('bed.berubah', async ({ unitIds }) => {
  for (const u of unitIds ?? []) pending.add(u);
  if (debounce) return;
  debounce = setTimeout(async () => {
    const ids = [...pending];
    pending.clear();
    debounce = null;
    try {
      await sinkron(ids.length ? ids : null);
    } catch (err) {
      console.error('[siranap]', err.message);
    }
  }, 5_000);
  debounce.unref?.();
});

// Sinkron berkala (RL 1.3 SIRS 6.3: ketersediaan TT diperbarui minimal 2× sehari) —
// jaring pengaman bila ada perubahan kapasitas dari master tempat tidur. Hanya bila aktif.
// Ber-kunci lintas instans (core/pekerja.js, N2-32). Sinkron karena event bed tetap di instans asal.
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('siranap-berkala', 4 * 60 * 60 * 1000, () => sinkron());

const router = Router();
router.use(requireAuth);
const lihat = requirePermission('satusehat.lihat', 'satusehat.mapping', 'rawat_inap.kelola_bed');
const kelola = requirePermission('satusehat.mapping', 'rawat_inap.kelola_bed');

router.get('/ketersediaan', lihat, async (_req, res) => {
  const cfg = await getIntegrasi(KODE);
  return ok(res, { aktif: cfg.aktif, rows: await hitungKetersediaan() });
});

router.get('/mapping', lihat, async (_req, res) =>
  ok(res, await query(`SELECT sm.*, u.nama AS unit_nama, kl.nama AS kelas_nama FROM siranap_mapping sm JOIN unit u ON u.id = sm.unit_id JOIN kelas kl ON kl.id = sm.kelas_id ORDER BY u.nama, kl.urutan`)),
);

const mapSchema = z.object({
  unit_id: zx.id('Ruang wajib dipilih'),
  kelas_id: zx.id('Kelas wajib dipilih'),
  id_tt: zx.str(20, 'Kode tipe TT SIRANAP wajib diisi'),
  ruang: zx.str(120, 'Nama ruang wajib diisi'),
  aktif: zx.bool().default(true),
});
router.put('/mapping', kelola, validate({ body: mapSchema }), async (req, res) => {
  const b = req.body;
  const unit = await queryOne(`SELECT id FROM unit WHERE id = ? AND jenis IN (${SQL_JENIS_RAWAT})`, [b.unit_id]);
  if (!unit) throw BadRequest('Unit harus ruang rawat (rawat inap, ICU/HCU/NICU/PICU, perinatologi, jiwa, VK)');
  await query(
    // id_t_tt (baris di RS Online) hanya berlaku untuk pasangan id_tt + ruang lama; bila diganti,
    // kosongkan agar sinkron berikutnya mencari/membuat baris yang benar (bukan menimpa baris lama).
    // Urutan penting: id_t_tt dievaluasi sebelum id_tt/ruang diperbarui.
    `INSERT INTO siranap_mapping (unit_id, kelas_id, id_tt, ruang, aktif) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE id_t_tt = IF(id_tt <=> VALUES(id_tt) AND ruang <=> VALUES(ruang), id_t_tt, NULL),
       id_tt = VALUES(id_tt), ruang = VALUES(ruang), aktif = VALUES(aktif)`,
    [b.unit_id, b.kelas_id, b.id_tt, b.ruang, b.aktif ? 1 : 0],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'siranap_mapping', entitasId: `${b.unit_id}-${b.kelas_id}`, data: b });
  return ok(res, await queryOne('SELECT * FROM siranap_mapping WHERE unit_id = ? AND kelas_id = ?', [b.unit_id, b.kelas_id]));
});

router.delete('/mapping/:id', kelola, async (req, res) => {
  const r = await query('DELETE FROM siranap_mapping WHERE id = ?', [paramId(req)]);
  if (!r.affectedRows) throw NotFound('Pemetaan SIRANAP');
  await audit(req, { aksi: 'DELETE', entitas: 'siranap_mapping', entitasId: req.params.id });
  return ok(res, { id: Number(req.params.id) });
});

router.get('/referensi', kelola, async (req, res) => {
  const json = await siranapRequest('GET', PATHS.referensi, undefined, { penggunaId: req.user.id });
  const list = json?.tempat_tidur ?? json?.data ?? [];
  return ok(res, list.map((t) => ({ value: String(t.kode_tt ?? t.id_tt ?? t.kode), label: `${t.kode_tt ?? t.id_tt ?? t.kode} — ${t.nama_tt ?? t.tt ?? t.nama}` })));
});

/** Saran tipe TT untuk ruang yang belum dipetakan (jenis unit khusus, kelas, status KRIS). */
router.get('/saran', kelola, async (req, res) => {
  const json = await siranapRequest('GET', PATHS.referensi, undefined, { penggunaId: req.user.id });
  const ref = (json?.tempat_tidur ?? json?.data ?? []).map((t) => ({ value: String(t.kode_tt ?? t.id_tt ?? t.kode), label: `${t.kode_tt ?? t.id_tt ?? t.kode} — ${t.nama_tt ?? t.tt ?? t.nama}` }));
  const rows = await hitungKetersediaan();
  return ok(res, Object.fromEntries(rows.filter((r) => !r.id_tt).map((r) => [`${r.unit_id}-${r.kelas_id}`, saranIdTt(r, ref)]).filter(([, v]) => v)));
});

router.post('/sinkron', kelola, validate({ body: z.object({ unit_id: zx.optId() }) }), async (req, res) => {
  await requireIntegrasi(KODE); // tombol manual: 503 INTEGRASI_NONAKTIF yang jelas
  const out = await sinkron(req.body.unit_id ? [req.body.unit_id] : null, req.user.id);
  await audit(req, { aksi: 'SYNC', entitas: 'siranap', data: out });
  return ok(res, out);
});

export default { prefix: '/siranap', router };
